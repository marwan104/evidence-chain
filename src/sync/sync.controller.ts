import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { SyncEvidenceDto } from './dto/sync.dto';
import { SyncService } from './sync.service';

@ApiTags('offline sync')
@ApiBearerAuth()
@Controller('sync')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Post('evidence')
  @HttpCode(200)
  @Roles(Role.FIELD_OFFICER, Role.ADMIN)
  @ApiOperation({
    summary: 'Upload a batch of evidence recorded offline. Safe to retry: items are matched by clientId',
  })
  syncEvidence(@Body() dto: SyncEvidenceDto, @CurrentUser() user: AuthUser) {
    return this.sync.syncEvidence(dto, user);
  }
}
