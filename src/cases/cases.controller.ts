import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { CasesService } from './cases.service';
import { CreateCaseDto, ListCasesQueryDto, UpdateCaseStatusDto } from './dto/case.dto';

@ApiTags('cases')
@ApiBearerAuth()
@Controller('cases')
export class CasesController {
  constructor(private readonly cases: CasesService) {}

  @Post()
  @Roles(Role.FIELD_OFFICER, Role.ADMIN)
  @ApiOperation({ summary: 'Register a new case (field officer / admin)' })
  create(@Body() dto: CreateCaseDto, @CurrentUser() user: AuthUser) {
    return this.cases.create(dto, user);
  }

  @Get()
  @ApiOperation({ summary: 'List cases with pagination, status filter and search' })
  findAll(@Query() query: ListCasesQueryDto) {
    return this.cases.findAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Case details with its evidence items' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.cases.findOne(id);
  }

  @Patch(':id/status')
  @Roles(Role.EXAMINER, Role.ADMIN)
  @ApiOperation({ summary: 'Change case status (cannot close while evidence is unfinished)' })
  updateStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCaseStatusDto) {
    return this.cases.updateStatus(id, dto);
  }
}
