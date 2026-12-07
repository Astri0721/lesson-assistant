import { Module } from '@nestjs/common'
import { ImportModule } from './import/import.module.js'
import { LogsModule } from './logs/logs.module.js'
import { NotesModule } from './notes/notes.module.js'
import { StateModule } from './state/state.module.js'

@Module({
  imports: [StateModule, NotesModule, ImportModule, LogsModule],
})
export class AppModule {}
