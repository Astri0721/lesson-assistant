import { Body, Controller, Post, UseGuards } from '@nestjs/common'
import { OriginGuard } from '../origin/origin.guard.js'
import { ImportService } from './import.service.js'

@Controller('api/import')
export class ImportController {
  constructor(private readonly importService: ImportService) {}

  @Post('resolve')
  @UseGuards(OriginGuard)
  resolve(@Body() body: Record<string, unknown>) {
    return this.importService.resolve(typeof body.input === 'string' ? body.input : '')
  }

  @Post('start')
  @UseGuards(OriginGuard)
  start(@Body() body: Record<string, unknown>) {
    return this.importService.start(body)
  }

  @Post('cancel')
  @UseGuards(OriginGuard)
  cancel() {
    return this.importService.cancel()
  }
}
