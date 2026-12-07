import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common'
import { OriginGuard } from '../origin/origin.guard.js'
import { NotesService } from './notes.service.js'

@Controller('api/notes')
export class NotesController {
  constructor(private readonly notesService: NotesService) {}

  @Get(':id')
  get(@Param('id') id: string) {
    return this.notesService.get(id)
  }

  @Post(':id')
  @UseGuards(OriginGuard)
  post(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.notesService.perform(id, body)
  }
}
