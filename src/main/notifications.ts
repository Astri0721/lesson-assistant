import { Notification } from 'electron'
import type { NavigateTarget } from '../shared/ipc'
import type { Snapshot } from '../shared/api-types'
import type { AppSettings } from '../shared/settings'

export interface DesktopNotifierOptions {
  getSettings: () => AppSettings
  showWindow: () => void
  sendNavigate: (target: NavigateTarget) => void
  iconPath: string
  logApp: (message: string) => void
}

export function createDesktopNotifier(options: DesktopNotifierOptions): (title: string, body: string, target?: NavigateTarget) => void {
  const live = new Set<Notification>()
  return (title, body, target) => {
    if (!options.getSettings().notificationsEnabled || !Notification.isSupported()) return
    try {
      const notification = new Notification({ title, body, icon: options.iconPath })
      notification.on('click', () => {
        options.showWindow()
        setTimeout(() => options.sendNavigate(target ?? {}), 120)
      })
      notification.on('close', () => live.delete(notification))
      live.add(notification)
      notification.show()
    } catch (error) {
      options.logApp('发送桌面通知失败：' + (error instanceof Error ? error.message : String(error)))
    }
  }
}

export type SnapshotWatcher = ((snapshot: Snapshot) => void) & { reset: () => void }

export function createSnapshotWatcher(
  push: (title: string, body: string, target?: NavigateTarget) => void,
): SnapshotWatcher {
  const state = {
    seeded: false,
    notes: new Map<string, string>(),
    importState: 'none',
    study: new Map<string, string>(),
    quiz: new Map<string, string>(),
  }

  const watcher = ((snapshot: Snapshot): void => {
    const notes = snapshot.notes.notes
    const currentIds = new Set(notes.map((note) => note.id))
    const importState = snapshot.import.hasJob ? snapshot.import.state : 'none'

    if (!state.seeded) {
      for (const note of notes) state.notes.set(note.id, note.status)
      state.importState = importState
      for (const item of snapshot.study?.items ?? []) {
        state.study.set(item.id, item.status)
        state.quiz.set(item.id, item.quizStatus ?? '')
      }
      state.seeded = true
      return
    }

    for (const note of notes) {
      const previous = state.notes.get(note.id)
      if (previous === undefined) {
        if (note.status === 'delivered') {
          push('新笔记已生成并投递', `${note.subject} · ${note.title}`, { tab: 'notes', noteId: note.id })
        } else if (note.status === 'failed' || note.status === 'gaveup') {
          push('新笔记已生成，但投递失败', `${note.subject} · ${note.title}`, { tab: 'notes', noteId: note.id })
        } else if (note.status !== 'baseline') {
          push('新笔记已生成', `${note.subject} · ${note.title}`, { tab: 'notes', noteId: note.id })
        }
      } else if (previous !== note.status) {
        if (note.status === 'delivered') {
          push('笔记已投递', `${note.subject} · ${note.title}`, { tab: 'notes', noteId: note.id })
        } else if (note.status === 'failed' || note.status === 'gaveup') {
          push(
            note.status === 'gaveup' ? '笔记已停止投递' : '笔记投递失败',
            `${note.subject} · ${note.title}${note.lastError ? '\n' + note.lastError : ''}`,
            { tab: 'notes', noteId: note.id },
          )
        }
      }
      state.notes.set(note.id, note.status)
    }
    for (const id of [...state.notes.keys()]) {
      if (!currentIds.has(id)) state.notes.delete(id)
    }

    const previousImport = state.importState
    if (previousImport !== importState) {
      const name = snapshot.import.collection?.title || '批量导入'
      const wasRunning = previousImport === 'running' || previousImport === 'pending'
      if (wasRunning && importState === 'done') {
        push(
          snapshot.import.errors > 0 ? '批量导入完成，有失败集' : '批量导入完成',
          `${name}：${snapshot.import.done}/${snapshot.import.total} 集${snapshot.import.errors > 0 ? `，失败 ${snapshot.import.errors} 集` : ''}`,
          { tab: 'import' },
        )
      } else if (wasRunning && importState === 'error') {
        push('批量导入出错', `${name}${snapshot.import.lastError ? '：' + snapshot.import.lastError : ''}`, { tab: 'import' })
      }
    }
    state.importState = importState

    const studyIds = new Set((snapshot.study?.items ?? []).map((item) => item.id))
    for (const item of snapshot.study?.items ?? []) {
      const previous = state.study.get(item.id)
      const previousQuiz = state.quiz.get(item.id)
      if (previous !== undefined && previous !== item.status) {
        if (item.status === 'done') {
          push('复习资料整理好了', `${item.subject} · ${item.title}`, { tab: 'study', studyId: item.id })
        } else if (item.status === 'error') {
          push('复习资料整理失败', `${item.subject} · ${item.title}${item.error ? '\n' + item.error : ''}`, { tab: 'study', studyId: item.id })
        }
      }
      if (previousQuiz !== undefined && previousQuiz !== (item.quizStatus ?? '')) {
        if (item.quizStatus === 'done') {
          push('复习题已生成', `${item.subject} · ${item.title} · ${item.quizCount ?? 0} 道题`, { tab: 'study', studyId: item.id })
        } else if (item.quizStatus === 'error') {
          push('复习题生成失败', `${item.subject} · ${item.title}${item.quizError ? '\n' + item.quizError : ''}`, { tab: 'study', studyId: item.id })
        }
      }
      state.study.set(item.id, item.status)
      state.quiz.set(item.id, item.quizStatus ?? '')
    }
    for (const id of [...state.study.keys()]) {
      if (!studyIds.has(id)) {
        state.study.delete(id)
        state.quiz.delete(id)
      }
    }
  }) as SnapshotWatcher

  watcher.reset = () => {
    state.seeded = false
    state.notes.clear()
    state.importState = 'none'
    state.study.clear()
    state.quiz.clear()
  }

  return watcher
}
