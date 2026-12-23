import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAppStore } from '../src/renderer/src/stores/app'
import * as api from '@/api'

vi.mock('@/api', () => ({ getNote: vi.fn(), postNoteAction: vi.fn(), getState: vi.fn() }))
vi.mock('@/composables/useTheme', () => ({}))
beforeEach(() => { setActivePinia(createPinia()) })

it('keeps the original draft on failed save and only switches after confirmation', async () => {
  const app = useAppStore()
  app.selectedId = 'A'
  app.editorBody = 'draft'
  await app.selectNote('B')
  expect(app.draftTarget).toBe('B')
  vi.mocked(api.postNoteAction).mockRejectedValueOnce(new Error('write'))
  await expect(app.selectNote('B', 'save')).rejects.toThrow('write')
  expect(app.editorBody).toBe('draft')
  expect(app.selectedId).toBe('A')
  vi.mocked(api.getNote).mockResolvedValueOnce({ note: { body: 'new' } } as never)
  await app.selectNote('B', 'discard')
  expect(app.editorBody).toBe('new')
})

it('retains the import form across page visits', () => {
  const store = useAppStore()
  store.importInput = 'BVabc'
  store.importLimit = 12
  store.importSelected = [4, 6]
  store.importDelivery = true
  store.openNotes()
  expect(useAppStore()).toMatchObject({
    importInput: 'BVabc', importLimit: 12, importSelected: [4, 6], importDelivery: true, importing: false,
  })
})
