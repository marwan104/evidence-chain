import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MinLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'officer@evidence.local' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'Officer@123' })
  @IsString()
  @MinLength(6)
  password: string;
}
