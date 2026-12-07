import { Module } from '@nestjs/common'
import { NotesModule } from './notes/notes.module.js'
import { StateModule } from './state/state.module.js'

@Module({
  imports: [StateModule, NotesModule],
})
export class AppModule {}
