import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class RevokeSealDto {
  @ApiPropertyOptional({ example: 'Label damaged in transit' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
