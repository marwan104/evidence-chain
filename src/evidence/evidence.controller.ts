import { Body, Controller, Get, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import {
  ChangeEvidenceStatusDto,
  CreateEvidenceDto,
  ListEvidenceQueryDto,
  TransferCustodyDto,
} from './dto/evidence.dto';
import { EvidenceService } from './evidence.service';

@ApiTags('evidence')
@ApiBearerAuth()
@Controller()
export class EvidenceController {
  constructor(private readonly evidence: EvidenceService) {}

  @Post('cases/:caseId/evidence')
  @Roles(Role.FIELD_OFFICER, Role.ADMIN)
  @ApiOperation({ summary: 'Register an evidence item in a case (201 = created, 200 = same clientId already existed)' })
  @ApiOkResponse({ description: 'Idempotent replay: the item with this clientId already exists' })
  async create(
    @Param('caseId', ParseUUIDPipe) caseId: string,
    @Body() dto: CreateEvidenceDto,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { evidence, created } = await this.evidence.create(caseId, dto, user);
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return evidence;
  }

  @Get('evidence')
  @ApiOperation({ summary: 'List evidence with filters (case, status, held by me, search)' })
  findAll(@Query() query: ListEvidenceQueryDto, @CurrentUser() user: AuthUser) {
    return this.evidence.findAll(query, user);
  }

  @Get('evidence/:id')
  @ApiOperation({ summary: 'Evidence details with files and current holder' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.evidence.findOne(id);
  }

  @Post('evidence/:id/transfer')
  @ApiOperation({ summary: 'Transfer custody to another user (current holder or admin)' })
  transfer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransferCustodyDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.evidence.transfer(id, dto, user);
  }

  @Patch('evidence/:id/status')
  @ApiOperation({ summary: 'Move the item through its lifecycle (validated by a state machine)' })
  changeStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeEvidenceStatusDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.evidence.changeStatus(id, dto, user);
  }
}
