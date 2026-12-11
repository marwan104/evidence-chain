import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ServeStaticModule } from '@nestjs/serve-static';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { join } from 'path';
import { AuthModule } from './auth/auth.module';
import { CasesModule } from './cases/cases.module';
import { PrismaExceptionFilter } from './common/filters/prisma-exception.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { validateEnv } from './config/env.validation';
import { CustodyModule } from './custody/custody.module';
import { EvidenceModule } from './evidence/evidence.module';
import { FilesModule } from './files/files.module';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { SealsModule } from './seals/seals.module';
import { StatsController } from './stats/stats.controller';
import { SyncModule } from './sync/sync.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    // Global rate limit: 120 requests per minute per IP (login has its own stricter limit).
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    // Landing page (/), dashboard (/app) and the public verify page (/verify)
    // are static files in public/. Locally and in Docker this module serves
    // them; on Vercel the CDN serves public/ directly.
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', 'public'),
      exclude: ['/api/{*path}', '/docs/{*path}'],
      serveStaticOptions: {
        // Kit files, photos and icons change only with a deploy: let browsers keep them for an
        // hour and a CDN (Vercel's is cleared on every deploy) for a day. Pages stay revalidated.
        setHeaders: (res, path) => {
          if (/[\\/]assets[\\/]/.test(path)) res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
        },
      },
    }),
    PrismaModule,
    AuthModule,
    UsersModule,
    CasesModule,
    EvidenceModule,
    CustodyModule,
    FilesModule,
    SyncModule,
    SealsModule,
  ],
  controllers: [StatsController, HealthController],
  providers: [
    // Guards run in this order: rate limit -> authentication -> authorization.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
  ],
})
export class AppModule {}
