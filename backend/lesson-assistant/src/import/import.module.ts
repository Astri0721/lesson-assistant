import { Module } from '@nestjs/common'
import { StateModule } from '../state/state.module.js'
import { ImportController } from './import.controller.js'
import { BILI_RESOLVER, ImportService } from './import.service.js'

@Module({
  imports: [StateModule],
  controllers: [ImportController],
  providers: [ImportService, { provide: BILI_RESOLVER, useValue: undefined }],
})
export class ImportModule {}
