import { Controller, Get, Header, Param, Req } from '@nestjs/common';
import { ApiGoneResponse, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { SealsService } from './seals.service';

/**
 * The only evidence endpoint that works without logging in. It is what a
 * prosecutor's or judge's phone opens after scanning the QR on a label.
 */
@ApiTags('public verification')
@Controller('public/verify')
export class PublicVerifyController {
  constructor(private readonly seals: SealsService) {}

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':token')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Verify an evidence label: re-hashes the custody chain and returns a privacy-safe summary' })
  @ApiNotFoundResponse({ description: 'Unknown token' })
  @ApiGoneResponse({ description: 'The label was revoked' })
  verify(@Param('token') token: string, @Req() req: Request) {
    return this.seals.publicVerify(token, { ip: req.ip, userAgent: req.get('user-agent') });
  }
}
