/* The public check behind an evidence label's QR code.
 * The token sits in the URL fragment (after #), so it is never sent in a Referer header
 * or written to an access log; this script reads it and asks the API to re-hash the chain.
 * Every value from the server goes through esc() before it is put into HTML.
 */
(() => {
  'use strict';

  const view = document.getElementById('view');
  const esc = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const words = (s) => String(s ?? '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
  const role = (r) => ({ FIELD_OFFICER: 'field officer', EXAMINER: 'examiner', ADMIN: 'administrator' })[r] || 'unknown role';
  const when = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const short = (h) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '—');
  const size = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`);
  const TICK = '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const CROSS = '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7 7 17"/></svg>';
  const DASH = '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>';

  function verdict(kind, icon, title, text) {
    return `<section class="result ${kind}"><span class="icon" aria-hidden="true">${icon}</span><div><h1>${title}</h1><p>${text}</p></div></section>`;
  }

  function step(e, brokenAt) {
    const broken = brokenAt && e.sequence >= brokenAt;
    let what = words(e.action);
    let who = `by the ${role(e.actorRole)}`;
    if (e.action === 'COLLECTED') what = 'Collected at the scene';
    if (e.action === 'TRANSFERRED') { what = 'Custody handed over'; who = `${role(e.fromRole)} → ${role(e.toRole)}`; }
    if (e.action === 'STATUS_CHANGED') what = `${words(e.fromStatus)} → ${words(e.toStatus)}`;
    if (e.action === 'FILE_ATTACHED') what = 'File attached';
    if (e.action === 'SEAL_ISSUED') what = 'Verification label issued';
    if (e.action === 'SEAL_REVOKED') what = 'Verification label revoked';
    return `<li class="${broken ? 'is-broken' : ''}">
      <span class="n">${esc(e.sequence)}</span>
      <b>${esc(what)}</b>
      <span class="who">${esc(who)} · ${esc(when(e.at))}</span>
      <span class="h">${esc(short(e.hash))}${e.fileSha256 ? ` · file ${esc(short(e.fileSha256))}` : ''}</span>
    </li>`;
  }

  function render(v) {
    const ok = v.status === 'INTACT';
    const top = ok
      ? verdict('is-ok', TICK, 'Chain intact', `All ${esc(v.chain.eventsChecked)} custody events were re-hashed just now and every link matches. Nothing was edited, removed or reordered.`)
      : verdict('is-bad', CROSS, `Tampering found at event ${esc(v.chain.brokenAtSequence)}`, `${esc(String(v.chain.reason || 'The stored record does not match its hash').replace(/[.!?]?\s*$/, '.'))} Treat this item’s record as unreliable and contact the lab.`);
    const since = v.label.eventsSinceIssue;
    const files = v.files.map((f, i) => `
      <li data-sha="${esc(f.sha256)}"><b>File ${i + 1}</b><span class="hint">${esc(f.mimeType)} · ${esc(size(f.sizeBytes))} · attached ${esc(when(f.attachedAt))}</span><span class="mono">${esc(f.sha256)}</span></li>`).join('');

    view.innerHTML = `${top}
      <section class="card">
        <h2>Evidence item</h2>
        <dl class="facts">
          <dt>Code</dt><dd class="mono">${esc(v.evidence.code)}</dd>
          <dt>Case</dt><dd class="mono">${esc(v.evidence.caseNumber)}</dd>
          <dt>Type</dt><dd>${esc(words(v.evidence.type))}</dd>
          <dt>Status</dt><dd>${esc(words(v.evidence.status))}</dd>
          <dt>Collected</dt><dd>${esc(when(v.evidence.collectedAt))}</dd>
          <dt>Label issued</dt><dd>${esc(when(v.label.issuedAt))}</dd>
        </dl>
        ${since ? `<p class="note">${esc(since)} event${since === 1 ? ' was' : 's were'} recorded after this label was printed. They are included below.</p>` : ''}
      </section>
      <section class="card">
        <h2>Chain of custody <span class="hint">${esc(v.chain.length)} events</span></h2>
        <ol class="steps">${v.custody.map((e) => step(e, ok ? null : v.chain.brokenAtSequence)).join('')}</ol>
      </section>
      ${v.files.length ? `<section class="card">
        <h2>Files <span class="hint">SHA-256 recorded at upload</span></h2>
        <ul class="files">${files}</ul>
        <div class="compare">
          <p>Have a copy of one of these files? Check it here. It is hashed on this device and never uploaded.</p>
          <label class="pick"><input type="file" id="compare-file" />Compare a file</label>
          <p class="out" id="compare-out" role="status"></p>
        </div>
      </section>` : ''}
      <p class="hint">Checked ${esc(when(v.verifiedAt))}. Chain head <span class="mono">${esc(short(v.chain.headHash))}</span></p>`;

    const input = document.getElementById('compare-file');
    if (input) input.addEventListener('change', () => compare(input.files[0]));
  }

  async function compare(file) {
    const out = document.getElementById('compare-out');
    document.querySelectorAll('.files li').forEach((li) => li.classList.remove('is-match'));
    if (!file) return;
    if (!window.crypto || !crypto.subtle) {
      out.className = 'out bad';
      out.textContent = 'This browser cannot hash files here (it needs a secure https page).';
      return;
    }
    out.className = 'out';
    out.textContent = `Hashing ${file.name}…`;
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const match = [...document.querySelectorAll('.files li')].find((li) => li.dataset.sha === hex);
    if (match) {
      match.classList.add('is-match');
      out.className = 'out ok';
      out.textContent = `✓ ${file.name} is identical to ${match.querySelector('b').textContent} in this record.`;
    } else {
      out.className = 'out bad';
      out.textContent = `✗ ${file.name} matches no file in this record (SHA-256 ${short(hex)}).`;
    }
  }

  async function check() {
    const token = decodeURIComponent(location.hash.slice(1));
    if (!/^[A-Za-z0-9_-]{32}$/.test(token)) {
      view.innerHTML = verdict('is-gone', DASH, 'No label code in this link', 'Scan the QR code on the evidence label again, or ask the lab for the link.');
      return;
    }
    try {
      const res = await fetch(`/api/public/verify/${encodeURIComponent(token)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data) return render(data);
      if (res.status === 410 && data) {
        view.innerHTML = verdict('is-bad', CROSS, 'This label was revoked',
          `The label for ${esc(data.evidenceCode)} was withdrawn on ${esc(when(data.revokedAt))}, usually because it was lost or damaged. Ask the lab for the item’s current label.`);
        return;
      }
      if (res.status === 404) {
        view.innerHTML = verdict('is-bad', CROSS, 'Label not recognised', 'No evidence label has this code. It may be mistyped, or the label is not from this lab.');
        return;
      }
      if (res.status === 429) {
        view.innerHTML = verdict('is-gone', DASH, 'Too many checks', 'This device checked many labels in a short time. Wait a minute and scan again.');
        return;
      }
      throw new Error(String(res.status));
    } catch {
      view.innerHTML = verdict('is-gone', DASH, 'Could not reach the lab’s server', 'Check the connection and scan the label again.');
    }
  }

  window.addEventListener('hashchange', check);
  check();
})();
