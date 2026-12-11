import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CaseStatus, EvidenceStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { paginated } from '../common/dto/pagination.dto';
import { formatReference } from '../common/utils/reference-number';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCaseDto, ListCasesQueryDto, UpdateCaseStatusDto } from './dto/case.dto';

const userSummary = { select: { id: true, name: true, role: true } } as const;

/** Evidence in these states is still being worked on, so the case can't close. */
const UNFINISHED_EVIDENCE: EvidenceStatus[] = ['COLLECTED', 'IN_TRANSIT', 'IN_LAB'];

@Injectable()
export class CasesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateCaseDto, user: AuthUser) {
    // nextval() is atomic: concurrent requests always get different numbers.
    const [{ nextval }] = await this.prisma.$queryRaw<{ nextval: bigint }[]>`SELECT nextval('case_number_seq')`;

    return this.prisma.case.create({
      data: {
        caseNumber: formatReference('CASE', nextval),
        title: dto.title,
        description: dto.description,
        location: dto.location,
        createdById: user.id,
      },
      include: { createdBy: userSummary },
    });
  }

  async findAll(q: ListCasesQueryDto) {
    const where: Prisma.CaseWhereInput = {
      ...(q.status && { status: q.status }),
      ...(q.search && {
        OR: [
          { caseNumber: { contains: q.search, mode: 'insensitive' } },
          { title: { contains: q.search, mode: 'insensitive' } },
          { location: { contains: q.search, mode: 'insensitive' } },
        ],
      }),
    };

    // Run the page query and the count in one round-trip.
    const [items, total] = await this.prisma.$transaction([
      this.prisma.case.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: { createdBy: userSummary, _count: { select: { evidence: true } } },
      }),
      this.prisma.case.count({ where }),
    ]);
    return paginated(items, total, q.page, q.limit);
  }

  async findOne(id: string) {
    const found = await this.prisma.case.findUnique({
      where: { id },
      include: {
        createdBy: userSummary,
        evidence: {
          orderBy: { createdAt: 'desc' },
          include: { currentHolder: userSummary, _count: { select: { files: true } } },
        },
      },
    });
    if (!found) throw new NotFoundException('Case not found');
    return found;
  }

  async updateStatus(id: string, dto: UpdateCaseStatusDto) {
    const existing = await this.prisma.case.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw new NotFoundException('Case not found');

    if (dto.status === CaseStatus.CLOSED) {
      const unfinished = await this.prisma.evidence.count({
        where: { caseId: id, status: { in: UNFINISHED_EVIDENCE } },
      });
      if (unfinished > 0) {
        throw new BadRequestException(
          `Cannot close the case: ${unfinished} evidence item(s) are not examined or archived yet`,
        );
      }
    }
    return this.prisma.case.update({ where: { id }, data: { status: dto.status } });
  }
}
