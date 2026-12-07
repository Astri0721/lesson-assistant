import { Module } from '@nestjs/common'
import { StateModule } from './state/state.module.js'

@Module({
  imports: [StateModule],
})
export class AppModule {}
