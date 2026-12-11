import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { CustodyModule } from '../custody/custody.module';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { StorageService } from './storage.service';

@Module({
  imports: [
    CustodyModule,
    // Size limit comes from env (MAX_UPLOAD_MB). Multer rejects bigger files
    // with 413 before they reach our code.
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        storage: memoryStorage(),
        limits: { fileSize: Number(config.get('MAX_UPLOAD_MB', 10)) * 1024 * 1024, files: 1 },
      }),
    }),
  ],
  controllers: [FilesController],
  providers: [FilesService, StorageService],
})
export class FilesModule {}
