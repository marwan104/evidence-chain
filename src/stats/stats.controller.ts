import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('stats')
export class StatsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'Counts for the dashboard overview' })
  async overview(@CurrentUser() user: AuthUser) {
    const [casesByStatus, evidenceByStatus, files, custodyEvents, heldByMe, recent] = await Promise.all([
      this.prisma.case.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.evidence.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.evidenceFile.count(),
      this.prisma.custodyEvent.count(),
      this.prisma.evidence.count({ where: { currentHolderId: user.id } }),
      this.prisma.custodyEvent.findMany({
        orderBy: { createdAt: 'desc' },
        take: 8,
        include: {
          actor: { select: { name: true, role: true } },
          evidence: { select: { id: true, evidenceCode: true } },
        },
      }),
    ]);

    const toMap = (rows: { status: string; _count: { _all: number } }[]) =>
      Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
    const sum = (rows: { _count: { _all: number } }[]) => rows.reduce((n, r) => n + r._count._all, 0);

    return {
      cases: { total: sum(casesByStatus), byStatus: toMap(casesByStatus) },
      evidence: { total: sum(evidenceByStatus), byStatus: toMap(evidenceByStatus), heldByMe },
      files,
      custodyEvents,
      recentActivity: recent,
    };
  }
}
