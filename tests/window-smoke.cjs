// Run after pnpm build with pnpm exec electron tests/window-smoke.cjs.
const { app, BrowserWindow, ipcMain } = require('electron')
const { join } = require('node:path')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
app.setPath('userData', mkdtempSync(join(tmpdir(), 'lesson-ui-')))
const title = '测试长标题'.repeat(15)
const note = { id: 'n', title, subject: '数学', chars: 42, status: 'pending', body: '正文' }
const item = { id: 's', title, subject: '数学', status: 'done', warnings: [], fileName: 'test.txt', kind: 'text' }
ipcMain.handle('settings:get', () => ({ settings: { appearance: { theme: 'dark', terminalEffects: false } } }))
ipcMain.handle('state:get', () => ({
  at: Date.now(), state: 'offline', engine: { fresh: false }, control: { enabled: true }, events: [],
  notes: { notes: [note], subjects: [], ledger: { counts: {} } },
  pipeline: { stages: [] }, import: { results: [], state: 'idle' }, study: { items: [item] },
}))
ipcMain.handle('note:get', () => ({ ok: true, note }))
ipcMain.handle('study:detail', () => ({ ok: true, detail: { meta: item } }))

async function exercise() {
  const win = new BrowserWindow({
    show: false, frame: false,
    webPreferences: { preload: join(__dirname, '../out/preload/index.mjs'), sandbox: false, backgroundThrottling: false },
  })
  const page = win.webContents
  const errors = []
  page.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
  const run = code => page.executeJavaScript(code)
  for (const scale of [1.25, 1.5]) {
    for (const [width, height] of [[800, 520], [960, 600]]) {
      win.setContentSize(width, height)
      await page.loadFile(join(__dirname, '../out/renderer/index.html'))
      page.enableDeviceEmulation({
        screenPosition: 'desktop', screenSize: { width, height }, viewPosition: { x: 0, y: 0 },
        deviceScaleFactor: scale, viewSize: { width, height }, scale: 1,
      })
      const report = await run(`(async () => {
        const q = s => document.querySelector(s)
        async function wait(s) {
          for (let i=0; i<100; i++) {
            if (q(s)?.offsetWidth) return q(s)
            await new Promise(resolve => setTimeout(resolve, 40))
          }
          throw new Error('missing ' + s + ' ' + document.body.innerText.slice(0,160))
        }
        const check = () => {
          for (const el of document.querySelectorAll('.content,.topbar,.panel,.editor-actions,.detail-actions')) {
            if (el.clientWidth && el.scrollWidth > el.clientWidth + 2) throw new Error('overflow ' + el.className)
          }
        }
        await wait('.now-card')
        check()
        for (const [tab, selector] of [['笔记管理','.note-row'],['复习资料','.study-item'],['批量导入','.link-row']]) {
          const button = await wait('.nav-item[title="'+tab+'"]')
          button.click()
          const row = await wait(selector)
          check()
          if (tab === '批量导入') continue
          row.focus()
          row.click()
          const back = await wait('.back-list')
          check()
          back.click()
          await wait(selector)
          if (document.activeElement !== row) throw new Error('focus ' + tab)
        }
        return [innerWidth,innerHeight,devicePixelRatio]
      })()`)
      console.log(report)
      assert.deepEqual(report.slice(0, 2), [width, height])
      assert.ok(Math.abs(report[2] - scale) < 0.001)
      page.disableDeviceEmulation()
    }
  }
  assert.deepEqual(errors, [])
}
app.whenReady().then(exercise).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
