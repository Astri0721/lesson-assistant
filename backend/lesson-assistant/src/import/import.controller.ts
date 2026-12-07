import { Body, Controller, Post } from '@nestjs/common'
import { ImportService } from './import.service.js'

@Controller('api/import')
export class ImportController {
  constructor(private readonly importService: ImportService) {}

  @Post('resolve')
  resolve(@Body() body: Record<string, unknown>) {
    return this.importService.resolve(typeof body.input === 'string' ? body.input : '')
  }

  @Post('start')
  start(@Body() body: Record<string, unknown>) {
    return this.importService.start(body)
  }

  @Post('cancel')
  cancel() {
    return this.importService.cancel()
  }
}
