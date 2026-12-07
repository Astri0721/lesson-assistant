import { Module } from '@nestjs/common'
import { StateModule } from '../state/state.module.js'
import { NotesController } from './notes.controller.js'
import { NotesService } from './notes.service.js'

@Module({
  imports: [StateModule],
  controllers: [NotesController],
  providers: [NotesService],
})
export class NotesModule {}
