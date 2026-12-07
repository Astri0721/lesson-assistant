/** 与 shared/notes-core.mjs 的函数签名对齐（运行时动态加载，这里只做类型声明）。 */

export interface NoteListItem {
  id: string
  subject: string
  title: string
  hash: string
  chars: number
  manualUpdatedAt: number
  [key: string]: unknown
}

export interface NotesCore {
  readJsonSafe(file: string, fallback: unknown): unknown
  atomicWrite(file: string, content: string): void
  ensureDir(dir: string): void
  listNotes(dir: string): NoteListItem[]
  readLedger(file: string): { primed: boolean; notes: Record<string, { status: string; sessionId?: string; [key: string]: unknown }> }
  readCourseState(file: string): { subjects?: Record<string, { videos: string[] }> }
  normTitle(text: string): string
  noteKey(subject: string, title: string): string
}

/** 传给 notes-core 高层操作（saveNoteBody/recategorizeNote/deleteNote）的视图。 */
export interface NoteView {
  manualsDir: string
  notesDir: string
  statePath: string
  ledgerPath: string
  outputDir: string
  python: string | null
  md2docx: string | null
}

export interface NoteWriteResult {
  ok: boolean
  error?: string
  needCreate?: boolean
  [key: string]: unknown
}

export interface NotesCoreFull extends NotesCore {
  findPython(): string | null
  resolveMd2docx(view: { dshHome: string; workspace: string }): string | null
  saveNoteBody(view: NoteView, arg: { subject: string; title: string; body: string }): NoteWriteResult
  recategorizeNote(view: NoteView, arg: { subject: string; title: string; toSubject: string; create: boolean }): NoteWriteResult
  deleteNote(view: NoteView, arg: { subject: string; title: string }): NoteWriteResult
}
