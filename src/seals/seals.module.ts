import { Module } from '@nestjs/common';
import { CustodyModule } from '../custody/custody.module';
import { PublicVerifyController } from './public-verify.controller';
import { SealsController } from './seals.controller';
import { SealsService } from './seals.service';

@Module({
  imports: [CustodyModule],
  controllers: [SealsController, PublicVerifyController],
  providers: [SealsService],
})
export class SealsModule {}
