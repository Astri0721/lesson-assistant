import { Body, Controller, Get, Post, Sse, UseGuards } from '@nestjs/common'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { from, interval, map, switchMap } from 'rxjs'
import type { Observable } from 'rxjs'
import { OriginGuard } from '../origin/origin.guard.js'
import { StateService } from './state.service.js'

interface SseEvent {
  data: string
}

const PORT = Number(process.env.PORT ?? 43130)

@Controller('api')
export class StateController {
  constructor(private readonly stateService: StateService) {}

  @Get('health')
  health() {
    return { ok: true, version: 1, port: PORT }
  }

  @Get('state')
  state() {
    return this.stateService.snapshot()
  }

  @Sse('events')
  events(): Observable<SseEvent> {
    return interval(3000).pipe(
      switchMap(() => from(this.stateService.snapshot())),
      map((data) => ({ data: JSON.stringify(data) })),
    )
  }

  @Post('control')
  @UseGuards(OriginGuard)
  async control(@Body() body: Record<string, unknown>) {
    const patch: Record<string, unknown> = {}
    for (const key of ['enabled', 'pollIntervalMs', 'stablePolls', 'bridgePollMs', 'deliverEnabled', 'serialization']) {
      if (Object.hasOwn(body, key)) patch[key] = body[key]
    }
    const control = this.stateService.writeControl(patch)
    return { ok: true, control }
  }

  @Post('engine/start')
  @UseGuards(OriginGuard)
  async startEngine() {
    if (!existsSync(this.stateService.paths.dshExe)) {
      return { ok: false, error: '找不到 DSH 可执行文件：' + this.stateService.paths.dshExe }
    }
    if (await this.stateService.engineOnline()) {
      return { ok: true, already: true, message: '引擎已在运行' }
    }
    const child = spawn(this.stateService.paths.dshExe, [], { detached: true, stdio: 'ignore', cwd: dirname(this.stateService.paths.dshExe) })
    child.unref()
    return { ok: true, started: true, message: '已启动 DSH Desktop，等待心跳…' }
  }

  @Get('foreground')
  foreground() {
    return { ok: true, foreground: this.stateService.readForeground(true) }
  }
}