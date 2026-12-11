import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { FilesService } from './files.service';

@ApiTags('evidence files')
@ApiBearerAuth()
@Controller('evidence/:evidenceId/files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @ApiOperation({ summary: 'Attach a photo / scan / PDF report. Its SHA-256 is recorded in the chain of custody' })
  upload(
    @Param('evidenceId', ParseUUIDPipe) evidenceId: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthUser,
  ) {
    return this.files.upload(evidenceId, file, user);
  }

  @Get()
  @ApiOperation({ summary: 'List files attached to an evidence item' })
  list(@Param('evidenceId', ParseUUIDPipe) evidenceId: string) {
    return this.files.list(evidenceId);
  }

  @Get(':fileId/download')
  @ApiOperation({ summary: 'Download the original file (streamed)' })
  async download(
    @Param('evidenceId', ParseUUIDPipe) evidenceId: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ) {
    const { file, stream } = await this.files.getForDownload(evidenceId, fileId);
    return new StreamableFile(stream, {
      type: file.mimeType,
      disposition: `attachment; filename="${encodeURIComponent(file.originalName)}"`,
      length: file.sizeBytes,
    });
  }

  @Post(':fileId/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Re-hash the stored file and check it was not altered since upload' })
  verify(
    @Param('evidenceId', ParseUUIDPipe) evidenceId: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ) {
    return this.files.verify(evidenceId, fileId);
  }
}
