import { HttpException, Injectable, Logger } from '@nestjs/common';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { EvidenceService } from '../evidence/evidence.service';
import { SyncEvidenceDto } from './dto/sync.dto';

export type SyncItemStatus = 'created' | 'duplicate' | 'failed';

export interface SyncItemResult {
  clientId: string;
  status: SyncItemStatus;
  evidenceId?: string;
  evidenceCode?: string;
  error?: string;
}

/**
 * Field devices work offline (no signal at many crime scenes), queue what
 * they record, and push it here when they reconnect. Connections drop
 * mid-request, so the device WILL resend batches it isn't sure about.
 *
 * Each item carries a clientId generated on the device, so:
 *  - first time we see it  -> 'created'
 *  - seen before           -> 'duplicate' (we return the existing item, nothing new is written)
 *  - invalid               -> 'failed' with the reason, without failing the rest of the batch
 */
@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(private readonly evidence: EvidenceService) {}

  async syncEvidence(dto: SyncEvidenceDto, user: AuthUser) {
    const results: SyncItemResult[] = [];

    // Sequential on purpose: keeps the device's order in the evidence codes,
    // and batches are small (max 100).
    for (const item of dto.items) {
      const { caseId, ...evidenceDto } = item;
      try {
        const { evidence, created } = await this.evidence.create(caseId, evidenceDto, user);
        results.push({
          clientId: item.clientId,
          status: created ? 'created' : 'duplicate',
          evidenceId: evidence.id,
          evidenceCode: evidence.evidenceCode,
        });
      } catch (err) {
        const message = err instanceof HttpException ? err.message : 'Unexpected error';
        if (!(err instanceof HttpException)) this.logger.error(err);
        results.push({ clientId: item.clientId, status: 'failed', error: message });
      }
    }

    const count = (s: SyncItemStatus) => results.filter((r) => r.status === s).length;
    return {
      deviceId: dto.deviceId ?? null,
      summary: { total: results.length, created: count('created'), duplicate: count('duplicate'), failed: count('failed') },
      results,
    };
  }
}
