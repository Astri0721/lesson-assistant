import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import type { NotesCoreFull, NoteWriteResult } from '../core/notes-types.js'
import { StateService } from '../state/state.service.js'

/**
 * 笔记域：与旧 web/server.mjs 的 /api/notes 行为一致。
 * 写操作一律先 withEnginePaused（串行化铁律：与 coursemap 的整文件原子写互斥）。
 */
@Injectable()
export class NotesService {
  constructor(private readonly state: StateService) {}

  private async core(): Promise<NotesCoreFull> {
    return this.state.core()
  }

  async get(id: string) {
    const core = await this.core()
    const note = core.listNotes(this.state.paths.manualsDir).find((n) => n.id === id)
    if (!note) throw new NotFoundException({ ok: false, error: '笔记不存在' })
    return { ok: true, note }
  }

  async perform(id: string, body: Record<string, unknown>) {
    const core = await this.core()
    const note = core.listNotes(this.state.paths.manualsDir).find((n) => n.id === id)
    if (!note) throw new NotFoundException({ ok: false, error: '笔记不存在' })
    const action = typeof body.action === 'string' ? body.action : ''
    if (action === 'edit') {
      let enginePaused = false
      const result: NoteWriteResult = await this.state.withEnginePaused(async (ctx) => {
        enginePaused = ctx.paused
        return core.saveNoteBody(await this.state.noteView(), {
          subject: note.subject,
          title: note.title,
          body: typeof body.body === 'string' ? body.body : '',
        })
      })
      if (!result.ok) throw new BadRequestException({ ...result, enginePaused })
      return { ...result, enginePaused }
    }
    if (action === 'recategorize') {
      const result: NoteWriteResult = await this.state.withEnginePaused(async () =>
        core.recategorizeNote(await this.state.noteView(), {
          subject: note.subject,
          title: note.title,
          toSubject: typeof body.subject === 'string' ? body.subject : '',
          create: body.create === true,
        }),
      )
      if (!result.ok) throw new BadRequestException(result)
      return result
    }
    if (action === 'delete') {
      const result: NoteWriteResult = await this.state.withEnginePaused(async () =>
        core.deleteNote(await this.state.noteView(), { subject: note.subject, title: note.title }),
      )
      if (!result.ok) throw new BadRequestException(result)
      return result
    }
    if (action === 'redeliver') {
      const control = this.state.readControl()
      const request = { id: 'r-' + Date.now(), type: 'redeliver', subject: note.subject, title: note.title, at: Date.now() }
      this.state.writeControl({ requests: [...control.requests, request] })
      const online = this.state.engineFresh(this.state.readEngine()) || (await this.state.engineOnline())
      return {
        ok: true,
        queued: true,
        online,
        message: online ? '已排入队列，引擎下一个心跳周期（≤2s）执行' : '引擎离线：已排入队列，启动引擎后自动执行',
      }
    }
    throw new BadRequestException({ ok: false, error: '未知操作：' + action })
  }
}
