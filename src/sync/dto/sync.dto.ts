import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { CreateEvidenceDto } from '../../evidence/dto/evidence.dto';

/** One item collected offline. clientId is REQUIRED here — it is what makes retries safe. */
export class SyncEvidenceItemDto extends CreateEvidenceDto {
  @ApiProperty({ description: 'UUID generated on the device when the item was recorded' })
  @IsUUID()
  declare clientId: string;

  @ApiProperty()
  @IsUUID()
  caseId: string;
}

export class SyncEvidenceDto {
  @ApiPropertyOptional({ example: 'tablet-field-07' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deviceId?: string;

  @ApiProperty({ type: [SyncEvidenceItemDto] })
  @ValidateNested({ each: true })
  @Type(() => SyncEvidenceItemDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  items: SyncEvidenceItemDto[];
}
