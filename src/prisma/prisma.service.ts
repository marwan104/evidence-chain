import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * One PrismaClient for the whole app. Nest providers are singletons by
 * default, so every service that injects PrismaService shares the same
 * connection pool instead of opening new connections.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({
      // Transactions that wait on a row lock need a little longer than
      // Prisma's defaults (2s to get a connection, 5s to finish).
      transactionOptions: { maxWait: 5_000, timeout: 10_000 },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
