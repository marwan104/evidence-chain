import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { publicBaseUrl } from '../common/utils/base-url';
import { RevokeSealDto } from './dto/seal.dto';
import { SealsService } from './seals.service';

@ApiTags('verification labels')
@ApiBearerAuth()
@Controller('evidence/:evidenceId')
export class SealsController {
  constructor(private readonly seals: SealsService) {}

  @Post('seals')
  @ApiOperation({ summary: 'Issue a verification label with a QR code (revokes the previous one)' })
  issue(
    @Param('evidenceId', ParseUUIDPipe) evidenceId: string,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    return this.seals.issue(evidenceId, user, publicBaseUrl(req));
  }

  @Get('seals')
  @ApiOperation({ summary: 'All labels issued for this item, with scan counts' })
  list(@Param('evidenceId', ParseUUIDPipe) evidenceId: string) {
    return this.seals.list(evidenceId);
  }

  @Post('seals/:sealId/revoke')
  @HttpCode(200)
  @ApiOperation({ summary: 'Revoke a label (lost or damaged). Its QR code then shows "revoked"' })
  revoke(
    @Param('evidenceId', ParseUUIDPipe) evidenceId: string,
    @Param('sealId', ParseUUIDPipe) sealId: string,
    @Body() dto: RevokeSealDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.seals.revoke(evidenceId, sealId, dto.reason, user);
  }

  @Get('label')
  @ApiOperation({ summary: 'Printable label data for the active seal: QR (SVG), verify URL, item summary' })
  label(@Param('evidenceId', ParseUUIDPipe) evidenceId: string, @Req() req: Request) {
    return this.seals.activeLabel(evidenceId, publicBaseUrl(req));
  }

  @Get('verifications')
  @ApiOperation({ summary: 'Recent public scans of this item’s labels' })
  verifications(@Param('evidenceId', ParseUUIDPipe) evidenceId: string) {
    return this.seals.verifications(evidenceId);
  }
}
