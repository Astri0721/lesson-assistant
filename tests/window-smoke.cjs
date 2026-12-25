// Run after pnpm build with pnpm exec electron tests/window-smoke.cjs.
const { app, BrowserWindow, ipcMain } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
app.setPath('userData', mkdtempSync(join(tmpdir(), 'lesson-ui-')))
const title = '测试长标题'.repeat(15)
const note = { id: 'n', title, subject: '数学', chars: 42, status: 'pending', body: '正文' }
const item = { id: 's', title, subject: '数学', status: 'done', warnings: [], fileName: 'test.txt', kind: 'text' }
let collapsed = false
let online = false
ipcMain.handle('settings:get', () => ({ settings: { appearance: { theme: 'dark', terminalEffects: false, sidebarCollapsed: collapsed } } }))
ipcMain.handle('state:get', () => ({
  at: Date.now(), state: online ? 'running' : 'offline', engine: { fresh: online }, control: { enabled: true }, events: [],
  dsh: { mode: 'desktop', cli: 'test', plugins: [], dshExeExists: true, desktopRunning: online },
  notes: { notes: [note], subjects: [], ledger: { counts: {} } },
  pipeline: { stages: [] }, import: { results: [], state: 'idle' }, study: { items: [item] },
}))
ipcMain.handle('note:get', () => ({ ok: true, note }))
let trash = []
ipcMain.handle('notes:trash', () => ({ items: trash, skipped: 0 }))
ipcMain.handle('notes:clear-trash', (_event, revisions) => {
  assert.deepEqual(revisions, trash.map(item => item.revision))
  const removed = trash.length
  trash = []
  return { canceled: false, removed, failed: [] }
})
ipcMain.handle('study:detail', () => ({ ok: true, detail: { meta: item } }))

async function exercise() {
  const win = new BrowserWindow({
    show: false, frame: false,
    webPreferences: { preload: join(__dirname, '../out/preload/index.mjs'), sandbox: false, offscreen: true, backgroundThrottling: false },
  })
  const page = win.webContents
  const errors = []
  page.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
  const run = code => page.executeJavaScript(code)
  const screenshots = join(__dirname, '../release/window-smoke')
  mkdirSync(screenshots, { recursive: true })
  for (const scale of [1, 1.25, 1.5]) {
    for (const [width, height] of [[960, 600], [800, 520], [1040, 640]]) {
      for (const variant of [0, 1, 2, 3]) {
      collapsed = !!(variant & 1)
      online = !!(variant & 2)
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
        const heading = q('.crumb h1')
        if (heading.textContent !== '首页' || !heading.clientWidth || heading.scrollWidth > heading.clientWidth + 1)
          throw new Error('clipped title ' + heading.textContent + ' ' + heading.clientWidth)
        await wait('[aria-label="打开 DSH Desktop"]')
        for (const button of document.querySelectorAll('.topbar button, .topbar [role=switch]')) {
          const r = button.getBoundingClientRect()
          if (!r.width || r.right > innerWidth - 138 || !button.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)))
            throw new Error('blocked ' + button.outerHTML.slice(0, 140))
        }
        return [innerWidth,innerHeight,devicePixelRatio]
      })()`)
      if (width === 960 && variant === 0) {
        await run('document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))')
        const image = await page.capturePage(undefined, { stayHidden: true })
        assert.ok(!image.isEmpty())
        writeFileSync(join(screenshots, 'home-' + scale + '.png'), image.toPNG())
      }
      if (variant === 0 && width <= 960) await run(`(async () => {
        const wait = async s => {
          for (let i = 0; i < 100; i++) {
            const el = document.querySelector(s)
            if (el?.offsetWidth) return el
            await new Promise(resolve => setTimeout(resolve, 40))
          }
          throw new Error('missing ' + s)
        }
        const check = () => {
          for (const el of document.querySelectorAll('.content,.topbar,.panel,.editor-actions,.detail-actions'))
            if (el.clientWidth && el.scrollWidth > el.clientWidth + 2) throw new Error('overflow ' + el.className)
        }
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
      if (variant === 0 && width <= 960) {
        trash = Array.from({ length: 20 }, (_, i) => ({ id: String(i), title, subject: '数学', revision: 'v' + i }))
        await run(`(async () => {
          const wait = async selector => {
            for (let i = 0; i < 100; i++) {
              const el = document.querySelector(selector)
              if (el?.offsetWidth) return el
              await new Promise(resolve => setTimeout(resolve, 40))
            }
            throw new Error('missing ' + selector)
          }
          document.querySelector('.nav-item[title="笔记管理"]').click()
          const back = await wait('.notes-layout .back-list')
          back.click()
          const openTrash = await wait('.list-head button')
          openTrash.click()
          const list = await wait('.trash-list')
          if (list.scrollHeight <= list.clientHeight) throw new Error('expected scrollable trash')
          const clear = await wait('.n-card__footer button')
          const rect = clear.getBoundingClientRect()
          if (rect.bottom > innerHeight || !clear.textContent.includes('清空回收站') || clear.disabled)
            throw new Error('clear button unavailable')
          clear.click()
          await wait('.trash-list p')
          if (!clear.disabled) throw new Error('clear button enabled when empty')
        })()`)
        assert.equal(trash.length, 0)
      }
      console.log(report)
      assert.deepEqual(report.slice(0, 2), [width, height])
      assert.ok(Math.abs(report[2] - scale) < 0.001)
      page.disableDeviceEmulation()
      }
    }
  }
  assert.deepEqual(errors, [])
}
app.whenReady().then(exercise).then(() => app.exit(0), error => { console.error(error); app.exit(1) })
