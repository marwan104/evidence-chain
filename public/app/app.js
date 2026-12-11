/* Evidence Chain dashboard — plain JavaScript, no build step.
 * Talks to the same API documented at /docs. Every value from the server
 * goes through esc() before it is put into HTML (prevents XSS).
 */
(() => {
  'use strict';

  // ---------- State & helpers ----------
  const state = {
    token: sessionStorage.getItem('ec_token'),
    user: JSON.parse(sessionStorage.getItem('ec_user') || 'null'),
    users: null,
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const content = $('#content');

  const esc = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const label = (s) => String(s ?? '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
  const badge = (s) => `<span class="badge b-${esc(s)}">${esc(label(s))}</span>`;
  const fmtDate = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const shortHash = (h) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '—');
  const fmtSize = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`);
  const can = (...roles) => state.user && roles.includes(state.user.role);

  // Must mirror src/evidence/evidence-status.machine.ts
  const TRANSITIONS = {
    COLLECTED: ['IN_TRANSIT'],
    IN_TRANSIT: ['IN_LAB'],
    IN_LAB: ['EXAMINED', 'IN_TRANSIT'],
    EXAMINED: ['ARCHIVED', 'IN_LAB'],
    ARCHIVED: [],
  };
  const RESTRICTED = { EXAMINED: ['EXAMINER', 'ADMIN'], ARCHIVED: ['EXAMINER', 'ADMIN'] };
  const ACTION_NAMES = {
    COLLECTED: 'Collected at the scene',
    FILE_ATTACHED: 'File attached',
    TRANSFERRED: 'Custody transferred',
    STATUS_CHANGED: 'Status changed',
    SEAL_ISSUED: 'Verification label issued',
    SEAL_REVOKED: 'Verification label revoked',
  };
  const actionName = (a) => ACTION_NAMES[a] || label(a);
  const plural = (n, word) => `${Number(n)} ${word}${Number(n) === 1 ? '' : 's'}`;
  const initials = (name) => String(name || '').replace(/^(Lt\.|Dr\.)\s*/, '').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  // A short, readable device name for the scan log (no full user agent on screen).
  const device = (ua) => {
    const u = String(ua || '');
    if (/iPhone|iPad/.test(u)) return 'iPhone or iPad';
    if (/Android/.test(u)) return 'Android phone';
    if (/Windows/.test(u)) return 'Windows computer';
    if (/Macintosh/.test(u)) return 'Mac';
    if (/Linux/.test(u)) return 'Linux computer';
    return u ? 'Other device' : 'Unknown device';
  };
  const EVIDENCE_TYPES = ['FINGERPRINT', 'PHOTO', 'DOCUMENT', 'WEAPON', 'BIOLOGICAL', 'DIGITAL', 'OTHER'];

  async function api(path, { method = 'GET', body, form, raw } = {}) {
    const headers = {};
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(`/api${path}`, { method, headers, body: payload });
    if (res.status === 401 && path !== '/auth/login') {
      logout();
      throw new Error('Your session expired — please sign in again');
    }
    if (raw && res.ok) return res;
    const isJson = (res.headers.get('content-type') || '').includes('json');
    const data = isJson ? await res.json() : null;
    if (!res.ok) {
      const msg = data && data.message ? (Array.isArray(data.message) ? data.message.join(', ') : data.message) : res.statusText;
      throw new Error(res.status === 429 ? 'Too many attempts — wait a minute and try again' : msg);
    }
    return data;
  }

  function toast(message, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type === 'error' ? 'error' : ''}`;
    el.textContent = message;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), 4000);
  }

  function setTitle(title, crumbs = '') {
    $('#page-title').textContent = title;
    $('#crumbs').innerHTML = crumbs;
    document.title = `${title} · Evidence Chain`;
  }

  function setActiveNav(key) {
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === key));
  }

  async function getUsers() {
    if (!state.users) state.users = await api('/users');
    return state.users;
  }

  // ---------- Modal ----------
  let modalSubmit = null;
  function openModal(title, fieldsHtml, onSubmit, submitLabel = 'Save') {
    $('#modal-title').textContent = title;
    $('#modal-form').innerHTML = `${fieldsHtml}
      <p class="form-error" id="modal-error" hidden></p>
      <div class="form-actions">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn btn-primary">${esc(submitLabel)}</button>
      </div>`;
    modalSubmit = onSubmit;
    $('#modal').hidden = false;
    const first = $('#modal-form input, #modal-form select, #modal-form textarea');
    if (first) first.focus();
  }
  function closeModal() {
    $('#modal').hidden = true;
    modalSubmit = null;
  }
  $('#modal').addEventListener('click', (e) => {
    if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#modal').hidden) closeModal();
  });
  $('#modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!modalSubmit) return;
    const btn = $('#modal-form [type=submit]');
    const errEl = $('#modal-error');
    btn.disabled = true;
    errEl.hidden = true;
    try {
      await modalSubmit(new FormData(e.target));
      closeModal();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- Auth ----------
  function showLogin() {
    $('#app-view').hidden = true;
    $('#login-view').hidden = false;
    document.title = 'Sign in · Evidence Chain';
    $('#login-form [name=email]').focus();
  }

  function showApp() {
    $('#login-view').hidden = true;
    $('#app-view').hidden = false;
    $('#user-name').textContent = state.user.name;
    $('#user-role').textContent = label(state.user.role);
    $('#user-avatar').textContent = initials(state.user.name);
    route();
  }

  function logout() {
    sessionStorage.removeItem('ec_token');
    sessionStorage.removeItem('ec_user');
    state.token = null;
    state.user = null;
    state.users = null;
    showLogin();
  }

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const errEl = $('#login-error');
    errEl.hidden = true;
    try {
      const res = await api('/auth/login', { method: 'POST', body: { email: f.get('email'), password: f.get('password') } });
      state.token = res.accessToken;
      state.user = res.user;
      sessionStorage.setItem('ec_token', res.accessToken);
      sessionStorage.setItem('ec_user', JSON.stringify(res.user));
      e.target.reset();
      if (!location.hash) location.hash = '#/';
      showApp();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  document.querySelectorAll('.role-card').forEach((b) =>
    b.addEventListener('click', () => {
      document.querySelectorAll('.role-card').forEach((x) => x.classList.toggle('is-on', x === b));
      $('#login-form [name=email]').value = b.dataset.email;
      $('#login-form [name=password]').value = b.dataset.password;
      $('#login-form [type=submit]').focus();
    }),
  );
  $('#logout').addEventListener('click', logout);

  // ---------- Router ----------
  const routes = [
    [/^#\/?$/, renderOverview],
    [/^#\/cases\/?$/, renderCases],
    [/^#\/cases\/([0-9a-f-]{36})$/, renderCase],
    [/^#\/evidence\/([0-9a-f-]{36})$/, renderEvidence],
    [/^#\/custody\/?$/, renderMyCustody],
  ];

  async function route() {
    if (!state.token) return showLogin();
    const hash = location.hash || '#/';
    const match = routes.find(([re]) => re.test(hash));
    content.innerHTML = '<p class="loading">Loading…</p>';
    try {
      if (!match) {
        location.hash = '#/';
        return;
      }
      const [re, render] = match;
      await render(...(hash.match(re).slice(1)));
      content.focus({ preventScroll: true });
    } catch (err) {
      content.innerHTML = `<div class="panel panel-body"><p class="form-error">${esc(err.message)}</p></div>`;
    }
  }
  window.addEventListener('hashchange', route);

  // Clickable table rows
  content.addEventListener('click', (e) => {
    const row = e.target.closest('tr[data-href]');
    if (row && !e.target.closest('a, button')) location.hash = row.dataset.href;
  });

  // ---------- Pages ----------
  async function renderOverview() {
    setTitle('Overview');
    setActiveNav('overview');
    const s = await api('/stats');
    const ev = s.evidence.byStatus;
    content.innerHTML = `
      <section class="stats">
        ${stat('Open cases', (s.cases.byStatus.OPEN || 0) + (s.cases.byStatus.UNDER_EXAMINATION || 0), `${s.cases.total} total`)}
        ${stat('Evidence items', s.evidence.total, `${s.files} files attached`)}
        ${stat('In the lab', (ev.IN_LAB || 0) + (ev.IN_TRANSIT || 0), `${ev.EXAMINED || 0} examined`)}
        ${stat('In my custody', s.evidence.heldByMe, `<a href="#/custody">View items →</a>`)}
      </section>
      <section class="grid-2">
        <div class="panel">
          <div class="panel-head"><h2>Recent custody activity</h2><span class="hint">${s.custodyEvents} events recorded</span></div>
          <ul class="activity">
            ${s.recentActivity.map((e) => `
              <li>
                <div class="what">
                  <a href="#/evidence/${esc(e.evidence.id)}"><b>${esc(e.evidence.evidenceCode)}</b></a>
                  · ${esc(describeAction(e))}
                  <div class="hint">by ${esc(e.actor.name)}</div>
                </div>
                <span class="when">${fmtDate(e.createdAt)}</span>
              </li>`).join('') || '<li class="empty">No activity yet</li>'}
          </ul>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Evidence by status</h2></div>
          <div class="panel-body">
            <table>
              <tbody>
                ${Object.keys(TRANSITIONS).map((st) => `<tr><td>${badge(st)}</td><td style="text-align:right"><b>${ev[st] || 0}</b></td></tr>`).join('')}
              </tbody>
            </table>
            <p class="hint" style="margin:14px 0 0">Every change of status, holder, file or label is written to a hash-chained,
            append-only custody log, so history cannot be edited without the next check finding it.</p>
          </div>
        </div>
      </section>`;
  }

  function stat(lbl, value, sub) {
    return `<div class="panel stat"><div class="label">${esc(lbl)}</div><div class="value">${esc(value)}</div><div class="sub">${sub}</div></div>`;
  }

  function describeAction(e) {
    switch (e.action) {
      case 'COLLECTED': return 'collected at the scene';
      case 'FILE_ATTACHED': return e.notes ? e.notes.replace(/^Attached/, 'attached') : 'file attached';
      case 'TRANSFERRED': return 'custody transferred';
      case 'STATUS_CHANGED': return `status → ${label(e.toStatus)}`;
      case 'SEAL_ISSUED': return 'verification label issued';
      case 'SEAL_REVOKED': return 'verification label revoked';
      default: return label(e.action);
    }
  }

  // ----- Cases list -----
  const casesQuery = { page: 1, status: '', search: '' };

  async function renderCases() {
    setTitle('Cases');
    setActiveNav('cases');
    const params = new URLSearchParams({ page: casesQuery.page, limit: 10 });
    if (casesQuery.status) params.set('status', casesQuery.status);
    if (casesQuery.search) params.set('search', casesQuery.search);
    const res = await api(`/cases?${params}`);

    content.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div class="toolbar">
            <input id="case-search" type="search" placeholder="Search number, title, location…" value="${esc(casesQuery.search)}" />
            <select id="case-status">
              <option value="">All statuses</option>
              ${['OPEN', 'UNDER_EXAMINATION', 'CLOSED'].map((s) => `<option value="${s}" ${casesQuery.status === s ? 'selected' : ''}>${label(s)}</option>`).join('')}
            </select>
          </div>
          ${can('FIELD_OFFICER', 'ADMIN') ? '<button class="btn btn-primary" id="new-case">+ New case</button>' : ''}
        </div>
        <div class="panel-body flush">
          <table>
            <thead><tr><th>Case</th><th>Title</th><th>Location</th><th>Status</th><th>Evidence</th><th>Opened</th></tr></thead>
            <tbody>
              ${res.data.map((c) => `
                <tr class="clickable" data-href="#/cases/${esc(c.id)}">
                  <td><a href="#/cases/${esc(c.id)}" class="mono">${esc(c.caseNumber)}</a></td>
                  <td>${esc(c.title)}</td>
                  <td>${esc(c.location || '—')}</td>
                  <td>${badge(c.status)}</td>
                  <td>${esc(c._count.evidence)}</td>
                  <td>${fmtDate(c.createdAt)}<div class="hint">${esc(c.createdBy.name)}</div></td>
                </tr>`).join('') || '<tr><td colspan="6" class="empty">No cases match</td></tr>'}
            </tbody>
          </table>
        </div>
        ${pager(res.meta)}
      </div>`;

    let t;
    $('#case-search').addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => { casesQuery.search = e.target.value.trim(); casesQuery.page = 1; renderCases(); }, 350);
    });
    $('#case-status').addEventListener('change', (e) => { casesQuery.status = e.target.value; casesQuery.page = 1; renderCases(); });
    content.querySelectorAll('[data-page]').forEach((b) =>
      b.addEventListener('click', () => { casesQuery.page = Number(b.dataset.page); renderCases(); }));
    const nc = $('#new-case');
    if (nc) nc.addEventListener('click', newCaseModal);
  }

  function pager(meta) {
    if (meta.totalPages <= 1) return '';
    return `<div class="pager">
      <span>Page ${meta.page} of ${meta.totalPages} · ${meta.total} total</span>
      <div class="actions">
        <button class="btn btn-sm" data-page="${meta.page - 1}" ${meta.page <= 1 ? 'disabled' : ''}>← Prev</button>
        <button class="btn btn-sm" data-page="${meta.page + 1}" ${meta.page >= meta.totalPages ? 'disabled' : ''}>Next →</button>
      </div></div>`;
  }

  function newCaseModal() {
    openModal('Register a new case', `
      <label>Title <input name="title" required minlength="3" maxlength="200" placeholder="e.g. Burglary — Nasr City pharmacy" /></label>
      <label>Location <input name="location" maxlength="300" placeholder="District, city" /></label>
      <label>Description <textarea name="description" maxlength="5000"></textarea></label>`,
    async (f) => {
      const created = await api('/cases', {
        method: 'POST',
        body: { title: f.get('title'), location: f.get('location') || undefined, description: f.get('description') || undefined },
      });
      toast(`Case ${created.caseNumber} registered`);
      location.hash = `#/cases/${created.id}`;
    }, 'Create case');
  }

  // ----- Case detail -----
  async function renderCase(id) {
    setActiveNav('cases');
    const c = await api(`/cases/${id}`);
    setTitle(c.title, `<a href="#/cases">Cases</a> / <span class="mono">${esc(c.caseNumber)}</span>`);

    const canAdd = can('FIELD_OFFICER', 'ADMIN') && c.status !== 'CLOSED';
    const canStatus = can('EXAMINER', 'ADMIN');

    content.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <h2>Case details</h2>
          <div class="actions">
            ${canStatus ? `<select id="case-status-select" class="btn btn-sm" aria-label="Case status">
              ${['OPEN', 'UNDER_EXAMINATION', 'CLOSED'].map((s) => `<option value="${s}" ${c.status === s ? 'selected' : ''}>${label(s)}</option>`).join('')}
            </select>` : ''}
          </div>
        </div>
        <div class="panel-body">
          <dl class="details">
            <dt>Case number</dt><dd class="mono">${esc(c.caseNumber)}</dd>
            <dt>Status</dt><dd>${badge(c.status)}</dd>
            <dt>Location</dt><dd>${esc(c.location || '—')}</dd>
            <dt>Description</dt><dd>${esc(c.description || '—')}</dd>
            <dt>Opened</dt><dd>${fmtDate(c.createdAt)} by ${esc(c.createdBy.name)}</dd>
          </dl>
        </div>
      </div>
      <div class="panel">
        <div class="panel-head">
          <h2>Evidence (${c.evidence.length})</h2>
          ${canAdd ? '<button class="btn btn-primary" id="add-evidence">+ Add evidence</button>' : ''}
        </div>
        <div class="panel-body flush">
          ${evidenceTable(c.evidence, false)}
        </div>
      </div>`;

    const sel = $('#case-status-select');
    if (sel) sel.addEventListener('change', async () => {
      try {
        await api(`/cases/${id}/status`, { method: 'PATCH', body: { status: sel.value } });
        toast(`Case status set to ${label(sel.value)}`);
        renderCase(id);
      } catch (err) {
        toast(err.message, 'error');
        sel.value = c.status;
      }
    });
    const add = $('#add-evidence');
    if (add) add.addEventListener('click', () => addEvidenceModal(id));
  }

  function evidenceTable(items, showCase) {
    return `<table>
      <thead><tr><th>Code</th>${showCase ? '<th>Case</th>' : ''}<th>Type</th><th>Description</th><th>Status</th><th>Held by</th><th>Files</th></tr></thead>
      <tbody>
        ${items.map((e) => `
          <tr class="clickable" data-href="#/evidence/${esc(e.id)}">
            <td><a href="#/evidence/${esc(e.id)}" class="mono">${esc(e.evidenceCode)}</a></td>
            ${showCase ? `<td class="mono">${esc(e.case ? e.case.caseNumber : '')}</td>` : ''}
            <td>${esc(label(e.type))}</td>
            <td>${esc(e.description)}</td>
            <td>${badge(e.status)}</td>
            <td>${esc(e.currentHolder ? e.currentHolder.name : '—')}</td>
            <td>${esc(e._count ? e._count.files : 0)}</td>
          </tr>`).join('') || `<tr><td colspan="${showCase ? 7 : 6}" class="empty">No evidence recorded yet</td></tr>`}
      </tbody></table>`;
  }

  function addEvidenceModal(caseId) {
    const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    openModal('Add evidence', `
      <label>Type
        <select name="type" required>${EVIDENCE_TYPES.map((t) => `<option value="${t}">${label(t)}</option>`).join('')}</select>
      </label>
      <label>Description <textarea name="description" required minlength="3" maxlength="2000" placeholder="What it is and where exactly it was found"></textarea></label>
      <label>Location at the scene <input name="location" maxlength="300" /></label>
      <label>Collected at <input name="collectedAt" type="datetime-local" value="${now}" /></label>`,
    async (f) => {
      const created = await api(`/cases/${caseId}/evidence`, {
        method: 'POST',
        body: {
          type: f.get('type'),
          description: f.get('description'),
          location: f.get('location') || undefined,
          collectedAt: f.get('collectedAt') ? new Date(f.get('collectedAt')).toISOString() : undefined,
          // Generated in the browser, like an offline field device would.
          // If this request is retried, the server returns the same item.
          clientId: crypto.randomUUID(),
        },
      });
      toast(`${created.evidenceCode} recorded — custody chain started`);
      location.hash = `#/evidence/${created.id}`;
    }, 'Record evidence');
  }

  // ----- Evidence detail -----
  async function renderEvidence(id) {
    setActiveNav('cases');
    const [e, events, , seals, scans] = await Promise.all([
      api(`/evidence/${id}`),
      api(`/evidence/${id}/custody`),
      getUsers(),
      api(`/evidence/${id}/seals`),
      api(`/evidence/${id}/verifications`),
    ]);
    const activeSeal = seals.find((s) => !s.revokedAt);
    const lbl = activeSeal ? await api(`/evidence/${id}/label`).catch(() => null) : null;
    setTitle(e.evidenceCode, `<a href="#/cases">Cases</a> / <a href="#/cases/${esc(e.case.id)}" class="mono">${esc(e.case.caseNumber)}</a> / evidence`);

    const isHolder = state.user.id === e.currentHolder.id || can('ADMIN');
    const nextStatuses = (TRANSITIONS[e.status] || []).filter((s) => !RESTRICTED[s] || RESTRICTED[s].includes(state.user.role));
    const archived = e.status === 'ARCHIVED';

    content.innerHTML = `
      <section class="grid-2">
        <div class="stack">
          <div class="panel">
            <div class="panel-head">
              <h2>Evidence item</h2>
              <div class="actions">
                ${isHolder && !archived ? '<button class="btn btn-sm" id="transfer-btn">Transfer custody</button>' : ''}
                ${isHolder && nextStatuses.length ? '<button class="btn btn-sm btn-primary" id="status-btn">Change status</button>' : ''}
              </div>
            </div>
            <div class="panel-body">
              <dl class="details">
                <dt>Code</dt><dd class="mono">${esc(e.evidenceCode)}</dd>
                <dt>Type</dt><dd>${esc(label(e.type))}</dd>
                <dt>Status</dt><dd>${badge(e.status)}</dd>
                <dt>Description</dt><dd>${esc(e.description)}</dd>
                <dt>Found at</dt><dd>${esc(e.location || '—')}</dd>
                <dt>Collected</dt><dd>${fmtDate(e.collectedAt)} by ${esc(e.collectedBy.name)}</dd>
                <dt>Current holder</dt><dd><b>${esc(e.currentHolder.name)}</b> <span class="hint">${esc(label(e.currentHolder.role))}</span></dd>
                <dt>Case</dt><dd><a href="#/cases/${esc(e.case.id)}">${esc(e.case.caseNumber)}</a> — ${esc(e.case.title)}</dd>
              </dl>
              ${!isHolder && !archived ? '<p class="hint" style="margin:14px 0 0">Only the current holder can transfer this item or change its status.</p>' : ''}
            </div>
          </div>
          <div class="panel">
            <div class="panel-head">
              <h2>Files (${e.files.length})</h2>
              ${!archived ? `<label class="btn btn-sm" for="file-input">Upload file</label>
              <input id="file-input" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" hidden />` : ''}
            </div>
            <div class="panel-body">
              <div class="files">
                ${e.files.map((f) => `
                  <div class="file" data-file="${esc(f.id)}">
                    ${f.mimeType.startsWith('image/') ? `<img class="thumb" alt="" data-thumb="${esc(f.id)}" />` : '<div class="thumb">PDF</div>'}
                    <div>
                      <div class="file-name">${esc(f.originalName)}</div>
                      <div class="file-meta">${fmtSize(f.sizeBytes)} · ${fmtDate(f.createdAt)} · ${esc(f.uploadedBy.name)}</div>
                      <div class="file-meta">SHA-256 <span class="hash" title="${esc(f.sha256)}">${esc(shortHash(f.sha256))}</span></div>
                      <div class="verify-result" data-result="${esc(f.id)}"></div>
                    </div>
                    <div class="actions">
                      <button class="btn btn-sm" data-verify="${esc(f.id)}">Verify</button>
                      <button class="btn btn-sm" data-download="${esc(f.id)}" data-name="${esc(f.originalName)}">Download</button>
                    </div>
                  </div>`).join('') || '<p class="hint" style="margin:0">No files yet. Photos, scans and PDF lab reports are hashed with SHA-256 on upload.</p>'}
              </div>
            </div>
          </div>
          ${labelPanel(e, events, seals, scans, lbl, isHolder)}
        </div>
        <div class="panel">
          <div class="panel-head">
            <h2>Chain of custody</h2>
            <button class="btn btn-sm" id="verify-chain">Verify chain</button>
          </div>
          <div class="panel-body">
            <div id="chain-result"></div>
            ${timeline(events)}
          </div>
        </div>
      </section>`;

    // Thumbnails need the auth header, so fetch them as blobs.
    content.querySelectorAll('[data-thumb]').forEach(async (img) => {
      try {
        const res = await api(`/evidence/${id}/files/${img.dataset.thumb}/download`, { raw: true });
        img.src = URL.createObjectURL(await res.blob());
      } catch { /* thumbnail is optional */ }
    });

    content.querySelectorAll('[data-verify]').forEach((b) => b.addEventListener('click', async () => {
      const out = $(`[data-result="${b.dataset.verify}"]`);
      out.textContent = 'Re-hashing stored file…';
      out.className = 'verify-result';
      try {
        const r = await api(`/evidence/${id}/files/${b.dataset.verify}/verify`, { method: 'POST' });
        out.textContent = r.intact ? '✓ Intact — stored file matches the hash recorded at upload' : `✗ ${r.reason}`;
        out.className = `verify-result ${r.intact ? 'ok' : 'bad'}`;
      } catch (err) {
        out.textContent = err.message;
        out.className = 'verify-result bad';
      }
    }));

    content.querySelectorAll('[data-download]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const res = await api(`/evidence/${id}/files/${b.dataset.download}/download`, { raw: true });
        const url = URL.createObjectURL(await res.blob());
        const a = Object.assign(document.createElement('a'), { href: url, download: b.dataset.name });
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (err) {
        toast(err.message, 'error');
      }
    }));

    const fileInput = $('#file-input');
    if (fileInput) fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      if (!file) return;
      const form = new FormData();
      form.append('file', file);
      try {
        const saved = await api(`/evidence/${id}/files`, { method: 'POST', form });
        toast(`Uploaded. SHA-256 ${shortHash(saved.sha256)} added to the chain`);
        renderEvidence(id);
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('#verify-chain').addEventListener('click', () => verifyChain(id));
    bindLabelPanel(e, lbl, activeSeal);
    const tb = $('#transfer-btn');
    if (tb) tb.addEventListener('click', () => transferModal(e));
    const sb = $('#status-btn');
    if (sb) sb.addEventListener('click', () => statusModal(e, nextStatuses));
  }

  function timeline(events) {
    const userName = (uid) => (state.users || []).find((u) => u.id === uid)?.name || 'user';
    return `<ol class="timeline">
      ${events.map((ev) => {
        let detail = '';
        if (ev.action === 'TRANSFERRED') detail = `${esc(userName(ev.fromUserId))} → <b>${esc(userName(ev.toUserId))}</b>`;
        if (ev.action === 'STATUS_CHANGED') detail = `${badge(ev.fromStatus)} → ${badge(ev.toStatus)}`;
        if (ev.action === 'FILE_ATTACHED') detail = `file hash <span class="hash">${esc(shortHash(ev.fileSha256))}</span>`;
        return `<li class="event" data-seq="${ev.sequence}">
          <span class="node">${ev.sequence}</span>
          <div class="event-head">
            <strong>${esc(actionName(ev.action))}</strong>
            <span class="event-time">${fmtDate(ev.createdAt)} · ${esc(ev.actor.name)}</span>
          </div>
          ${detail ? `<div class="event-body">${detail}</div>` : ''}
          ${ev.notes ? `<div class="event-body">${esc(ev.notes)}</div>` : ''}
          <div class="event-hashes">
            prev <span class="hash" title="${esc(ev.prevHash)}">${esc(shortHash(ev.prevHash))}</span>
            → hash <span class="hash" title="${esc(ev.hash)}">${esc(shortHash(ev.hash))}</span>
          </div>
        </li>`;
      }).join('')}
    </ol>`;
  }

  async function verifyChain(id) {
    const out = $('#chain-result');
    try {
      const r = await api(`/evidence/${id}/custody/verify`);
      content.querySelectorAll('.event').forEach((li) => {
        const seq = Number(li.dataset.seq);
        li.classList.toggle('verified', r.valid || seq < r.brokenAtSequence);
        li.classList.toggle('broken', !r.valid && seq >= r.brokenAtSequence);
      });
      out.innerHTML = r.valid
        ? `<div class="chain-banner ok"><span>✓</span><div><b>Chain intact</b>All ${esc(r.eventsChecked)} events re-hashed and every link matches. Nothing was edited, removed or reordered.</div></div>`
        : `<div class="chain-banner bad"><span>✗</span><div><b>Tampering found at event ${esc(r.brokenAtSequence)}</b>${esc(r.reason)}</div></div>`;
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function transferModal(e) {
    const users = (await getUsers()).filter((u) => u.id !== e.currentHolder.id && u.isActive);
    openModal(`Transfer ${e.evidenceCode}`, `
      <label>Hand over to
        <select name="toUserId" required>
          ${users.map((u) => `<option value="${esc(u.id)}">${esc(u.name)} — ${esc(label(u.role))}</option>`).join('')}
        </select>
      </label>
      <label>Notes <span class="hint">seal number, condition, where it was handed over</span>
        <textarea name="notes" maxlength="1000"></textarea>
      </label>`,
    async (f) => {
      await api(`/evidence/${e.id}/transfer`, { method: 'POST', body: { toUserId: f.get('toUserId'), notes: f.get('notes') || undefined } });
      toast('Custody transferred and recorded in the chain');
      renderEvidence(e.id);
    }, 'Transfer');
  }

  function statusModal(e, nextStatuses) {
    openModal(`Change status of ${e.evidenceCode}`, `
      <label>New status
        <select name="status" required>
          ${nextStatuses.map((s) => `<option value="${s}">${label(s)}</option>`).join('')}
        </select>
        <span class="hint">Currently ${esc(label(e.status))}. Only valid next steps are listed.</span>
      </label>
      <label>Notes <textarea name="notes" maxlength="1000"></textarea></label>`,
    async (f) => {
      await api(`/evidence/${e.id}/status`, { method: 'PATCH', body: { status: f.get('status'), notes: f.get('notes') || undefined } });
      toast(`Status changed to ${label(f.get('status'))}`);
      renderEvidence(e.id);
    }, 'Update status');
  }

  // ----- Verification label (QR) -----
  function labelPanel(e, events, seals, scans, lbl, isHolder) {
    const past = seals.filter((s) => s.revokedAt);
    const since = lbl ? Math.max(0, events.length - lbl.chainLength) : 0;
    const body = lbl
      ? `<div class="label-card">
          <div class="label-qr">${lbl.qrSvg /* SVG made by the server's QR library from the verify URL */}</div>
          <div class="label-info">
            <span class="k">Evidence</span><b class="mono">${esc(lbl.evidence.code)}</b>
            <span class="k">Case</span><span class="mono">${esc(lbl.evidence.caseNumber)}</span>
            <span class="k">Issued</span><span>${fmtDate(lbl.issuedAt)} by ${esc(lbl.issuedBy.name)}</span>
            <span class="k">Printed at</span><span>event ${esc(lbl.chainLength)} of ${esc(events.length)}</span>
          </div>
        </div>
        ${since ? `<p class="note" style="margin-top:12px">${since} event${since === 1 ? ' was' : 's were'} added after this label was printed. The QR still opens the full, current chain.</p>` : ''}
        <div class="label-actions">
          <button class="btn btn-sm btn-primary" id="print-label">Print label</button>
          <a class="btn btn-sm" href="${esc(lbl.verifyUrl)}" target="_blank" rel="noopener">Open public page</a>
          <button class="btn btn-sm" id="copy-label">Copy link</button>
          ${isHolder ? '<button class="btn btn-sm" id="reissue-label">Reissue</button><button class="btn btn-sm btn-danger" id="revoke-label">Revoke</button>' : ''}
        </div>`
      : `<div class="label-empty">
          <p>No label yet. A label puts a QR code on the evidence bag, so a prosecutor or a judge can check this chain from a phone without signing in.</p>
          ${isHolder ? '<button class="btn btn-sm btn-primary" id="issue-label">Issue label</button>' : '<p class="hint">Only the current holder can issue a label.</p>'}
        </div>`;
    const scanList = scans.slice(0, 6).map((v) => `
      <li><span>${badge(v.result)} <span class="hint">${esc(device(v.userAgent))}</span></span><span class="when">${fmtDate(v.verifiedAt)}</span></li>`).join('');
    const history = past.map((s) => `
      <li><span>Revoked${s.revokeReason ? `: ${esc(s.revokeReason)}` : ''} <span class="hint">${plural(s._count.verifications, 'scan')}</span></span><span class="when">${fmtDate(s.revokedAt)}</span></li>`).join('');
    return `<div class="panel">
      <div class="panel-head"><h2>Court verification label</h2>${lbl ? `<span class="hint">${plural(activeScanCount(seals), 'scan')} of this label</span>` : ''}</div>
      <div class="panel-body">
        ${body}
        ${scans.length ? `<div class="sub-head"><span>Recent scans</span><span class="hint">${esc(scans.length)} logged</span></div><ul class="scans">${scanList}</ul>` : ''}
        ${past.length ? `<div class="sub-head"><span>Earlier labels</span></div><ul class="history">${history}</ul>` : ''}
      </div>
    </div>`;
  }

  function activeScanCount(seals) {
    const s = seals.find((x) => !x.revokedAt);
    return s ? s._count.verifications : 0;
  }

  function bindLabelPanel(e, lbl, activeSeal) {
    const issue = async () => {
      await api(`/evidence/${e.id}/seals`, { method: 'POST' });
      toast('Label issued and added to the custody chain');
      renderEvidence(e.id);
    };
    const issueBtn = $('#issue-label');
    if (issueBtn) issueBtn.addEventListener('click', () => issue().catch((err) => toast(err.message, 'error')));

    if (!lbl) return;
    $('#print-label').addEventListener('click', () => printLabel(lbl));
    $('#copy-label').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(lbl.verifyUrl);
        toast('Link copied');
      } catch {
        toast(lbl.verifyUrl);
      }
    });
    const re = $('#reissue-label');
    if (re) re.addEventListener('click', () => openModal('Reissue the label', `
      <p class="hint" style="margin:0">The current QR code stops working and reads “revoked”. A new label is issued, and both steps are written to the custody chain.</p>`,
      issue, 'Reissue label'));
    const rv = $('#revoke-label');
    if (rv) rv.addEventListener('click', () => openModal('Revoke the label', `
      <label>Reason <span class="hint">optional, shown in the label history</span>
        <input name="reason" maxlength="300" placeholder="e.g. Label damaged in transit" />
      </label>`,
      async (f) => {
        await api(`/evidence/${e.id}/seals/${activeSeal.id}/revoke`, { method: 'POST', body: { reason: f.get('reason') || undefined } });
        toast('Label revoked. Its QR code now reads “revoked”');
        renderEvidence(e.id);
      }, 'Revoke label'));
  }

  function printLabel(lbl) {
    $('#print-area').innerHTML = `
      <div class="print-label">
        <div>${lbl.qrSvg}</div>
        <div>
          <span class="k">Evidence</span><div class="code">${esc(lbl.evidence.code)}</div>
          <span class="k">Case</span><div>${esc(lbl.evidence.caseNumber)}</div>
          <span class="k">Type</span><div>${esc(label(lbl.evidence.type))}</div>
          <span class="k">Issued</span><div>${fmtDate(lbl.issuedAt)}</div>
        </div>
        <div class="url">Scan to check the chain of custody · ${esc(lbl.verifyUrl.replace(/#.*$/, ''))}</div>
      </div>`;
    window.print();
  }

  // ----- My custody -----
  async function renderMyCustody() {
    setTitle('In my custody');
    setActiveNav('custody');
    const res = await api('/evidence?holder=me&limit=100');
    content.innerHTML = `
      <div class="panel">
        <div class="panel-head"><h2>Items you are responsible for (${res.meta.total})</h2></div>
        <div class="panel-body flush">${evidenceTable(res.data, true)}</div>
      </div>`;
  }

  // ---------- Boot ----------
  if (state.token && state.user) {
    getUsers().catch(() => {});
    showApp();
  } else {
    showLogin();
  }
})();
