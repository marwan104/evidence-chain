import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CustodyService } from './custody.service';

@ApiTags('chain of custody')
@ApiBearerAuth()
@Controller('evidence/:evidenceId/custody')
export class CustodyController {
  constructor(private readonly custody: CustodyService) {}

  @Get()
  @ApiOperation({ summary: 'Full chain of custody for an evidence item, oldest first' })
  list(@Param('evidenceId', ParseUUIDPipe) evidenceId: string) {
    return this.custody.listForEvidence(evidenceId);
  }

  @Get('verify')
  @ApiOperation({ summary: 'Recompute every hash and report whether the chain was tampered with' })
  verify(@Param('evidenceId', ParseUUIDPipe) evidenceId: string) {
    return this.custody.verify(evidenceId);
  }
}
