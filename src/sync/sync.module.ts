import { Module } from '@nestjs/common';
import { EvidenceModule } from '../evidence/evidence.module';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';

@Module({
  imports: [EvidenceModule],
  controllers: [SyncController],
  providers: [SyncService],
})
export class SyncModule {}
