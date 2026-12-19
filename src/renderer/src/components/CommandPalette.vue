<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useMessage } from 'naive-ui'
import * as api from '@/api'
import { useAppStore } from '@/stores/app'
import { useTheme } from '@/composables/useTheme'
import { allTabs } from '@/navigation'
import { engineStateInfo } from '@/utils/status'
import AppIcon from './AppIcon.vue'

interface CommandItem {
  id: string
  group: string
  label: string
  hint: string
  icon: string
  keywords: string
  run: () => void | Promise<void>
}

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const store = useAppStore()
const message = useMessage()
const { appearance, isDark } = useTheme()

const query = ref('')
const selected = ref(0)
const terminalMode = ref(false)
const terminalLines = ref<string[]>([])
const inputRef = ref<HTMLInputElement | null>(null)

const initialTerminalLines = [
  'LESSON-ASSISTANT // DARK TERMINAL',
  '本地离线终端，输入 help 查看可用命令。',
]

function openError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function toggleTheme() {
  await store.saveAppearance({ theme: isDark.value ? 'light' : 'dark' })
}

async function toggleDensity() {
  await store.saveAppearance({ density: appearance.value.density === 'compact' ? 'comfortable' : 'compact' })
}

async function toggleEffects() {
  await store.saveAppearance({ terminalEffects: !appearance.value.terminalEffects })
}

async function toggleSidebar() {
  await store.saveAppearance({ sidebarCollapsed: !appearance.value.sidebarCollapsed })
}

async function openDsh() {
  const result = await api.openDshGui()
  if (!result.ok) message.error(result.message ?? '无法打开 DSH 界面')
}

async function startEngine() {
  const result = await api.startEngine()
  if (!result.ok) message.error(result.error ?? result.message ?? '启动失败')
  else message.success(result.message ?? '已请求启动引擎')
  window.setTimeout(() => void store.refresh(), 3000)
}

async function refreshSnapshot() {
  await store.refresh()
  message.success('状态已刷新')
}

const commands = computed<CommandItem[]>(() => {
  const pages: CommandItem[] = allTabs.map((tab) => ({
    id: `page:${tab.key}`,
    group: '跳转页面',
    label: tab.label,
    hint: `${tab.code} · ${tab.description}`,
    icon: tab.icon,
    keywords: `${tab.key} ${tab.code} ${tab.description}`,
    run: () => {
      store.activeTab = tab.key
    },
  }))
  const actions: CommandItem[] = [
    {
      id: 'action:theme',
      group: '界面',
      label: isDark.value ? '切换到浅色主题' : '切换到深色主题',
      hint: '外观 · 主题',
      icon: isDark.value ? 'sun' : 'moon',
      keywords: 'theme dark light 主题 深浅 颜色',
      run: toggleTheme,
    },
    {
      id: 'action:density',
      group: '界面',
      label: appearance.value.density === 'compact' ? '切换为宽松信息密度' : '切换为紧凑信息密度',
      hint: '外观 · 信息密度',
      icon: 'layers',
      keywords: 'density compact comfortable 密度 间距',
      run: toggleDensity,
    },
    {
      id: 'action:effects',
      group: '界面',
      label: appearance.value.terminalEffects ? '关闭终端动效' : '开启终端动效',
      hint: '外观 · 启动自检与闪烁动画',
      icon: 'bolt',
      keywords: 'effects motion 动效 终端 彩蛋',
      run: toggleEffects,
    },
    {
      id: 'action:sidebar',
      group: '界面',
      label: appearance.value.sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏',
      hint: '快捷键 Ctrl+B',
      icon: 'panelLeft',
      keywords: 'sidebar collapse 侧边栏 折叠 展开',
      run: toggleSidebar,
    },
    {
      id: 'action:refresh',
      group: '系统',
      label: '刷新状态快照',
      hint: '重新拉取当前引擎、笔记与资料状态',
      icon: 'refresh',
      keywords: 'refresh reload 刷新 状态',
      run: refreshSnapshot,
    },
    {
      id: 'action:dsh',
      group: '系统',
      label: '打开 DSH 界面',
      hint: '在浏览器中打开 DeepSeek Harness',
      icon: 'external',
      keywords: 'dsh open 打开 界面',
      run: openDsh,
    },
  ]
  if (store.state === 'offline') {
    actions.push({
      id: 'action:engine',
      group: '系统',
      label: '启动引擎',
      hint: '恢复检测、总结与笔记生成',
      icon: 'play',
      keywords: 'engine start 启动 引擎',
      run: startEngine,
    })
  }
  return [...pages, ...actions]
})

const visible = computed(() => {
  if (terminalMode.value) return []
  const terms = query.value.trim().toLowerCase().split(/\s+/u).filter(Boolean)
  if (terms.length === 0) return commands.value
  return commands.value.filter((item) => {
    const haystack = `${item.label} ${item.hint} ${item.keywords}`.toLowerCase()
    return terms.every((term) => haystack.includes(term))
  })
})

function close() {
  emit('update:open', false)
}

function enterTerminal(initial = '') {
  terminalMode.value = true
  terminalLines.value = [...initialTerminalLines]
  query.value = initial
  void nextTick(() => inputRef.value?.focus())
}

function printTerminal(line: string) {
  terminalLines.value = [...terminalLines.value.slice(-180), line]
}

async function runTerminal(raw: string) {
  const text = raw.trim()
  if (!text) return
  printTerminal(`> ${text}`)
  query.value = ''
  const [name, ...args] = text.split(/\s+/u)
  const command = name.toLowerCase()
  try {
    switch (command) {
      case 'help':
        printTerminal('help    查看命令        status  查看当前状态')
        printTerminal('theme   切换主题        effects 切换终端动效')
        printTerminal('ls      列出页面        date    当前时间')
        printTerminal('whoami  身份确认        clear   清空屏幕')
        printTerminal('sudo    执行管理员请求  exit    返回命令面板')
        break
      case 'status': {
        const s = engineStateInfo(store.state)
        printTerminal(`engine  : ${s.label}`)
        printTerminal(`notes   : ${store.notes.length} 条`)
        printTerminal(`study   : ${store.studyItems.length} 份`)
        printTerminal(`pending : ${store.studyItems.filter((item) => item.status === 'processing').length} 份资料处理中`)
        break
      }
      case 'theme':
        await toggleTheme()
        printTerminal(`theme -> ${isDark.value ? 'dark' : 'light'}`)
        break
      case 'effects':
        await toggleEffects()
        printTerminal(`terminal effects -> ${appearance.value.terminalEffects ? 'on' : 'off'}`)
        break
      case 'ls': {
        printTerminal(allTabs.map((tab) => `${tab.code}  ${tab.label}`).join('   '))
        break
      }
      case 'date':
        printTerminal(new Date().toLocaleString('zh-CN', { hour12: false }))
        break
      case 'whoami':
        printTerminal('本地研究员 // 权限等级：自己的电脑')
        break
      case 'echo':
        printTerminal(args.join(' '))
        break
      case 'clear':
        terminalLines.value = []
        break
      case 'exit':
        close()
        break
      case 'sudo':
        printTerminal(args.length > 0 ? '权限校验通过：这台电脑归你管。' : '用法：sudo <一个你本来就能做的请求>')
        break
      case 'rm':
        printTerminal('已拦截：知识不能被删除。')
        break
      case 'coffee':
        printTerminal('正在冲泡…… 终端不提供咖啡，请手动休息一下。')
        break
      default:
        printTerminal(`command not found: ${name}（试试 help）`)
    }
  } catch (error) {
    printTerminal(`error: ${openError(error)}`)
  }
  await nextTick()
  inputRef.value?.focus()
}

async function execute(item: CommandItem) {
  close()
  try {
    await item.run()
  } catch (error) {
    message.error(openError(error))
  }
}

function executeSelected() {
  const item = visible.value[selected.value]
  if (item) void execute(item)
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    if (terminalMode.value) {
      terminalMode.value = false
      query.value = ''
      return
    }
    close()
    return
  }
  if (terminalMode.value) {
    if (event.key === 'Enter') {
      event.preventDefault()
      void runTerminal(query.value)
    } else if (event.key === 'Backspace' && query.value === '') {
      event.preventDefault()
      terminalMode.value = false
    }
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (visible.value.length > 0) selected.value = (selected.value + 1) % visible.value.length
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (visible.value.length > 0) selected.value = (selected.value - 1 + visible.value.length) % visible.value.length
  } else if (event.key === 'Enter') {
    event.preventDefault()
    executeSelected()
  }
}

watch(query, (value) => {
  selected.value = 0
  if (!terminalMode.value && value.trimStart().startsWith('>')) {
    enterTerminal(value.trimStart().slice(1).trimStart())
  }
})

watch(
  () => props.open,
  async (open) => {
    if (!open) {
      terminalMode.value = false
      query.value = ''
      return
    }
    terminalMode.value = false
    query.value = ''
    selected.value = 0
    await nextTick()
    inputRef.value?.focus()
  },
)

watch(visible, (items) => {
  if (selected.value >= items.length) selected.value = Math.max(0, items.length - 1)
})

onMounted(() => {
  void nextTick(() => inputRef.value?.focus())
})
</script>

<template>
  <Teleport to="body">
    <Transition name="cp">
      <div v-if="open" class="command-layer" @mousedown.self="close">
        <section class="command-panel" role="dialog" aria-modal="true" aria-label="命令面板">
          <div class="command-prompt-row">
            <span class="prompt-glyph" aria-hidden="true">{{ terminalMode ? '$' : '>' }}</span>
            <input
              ref="inputRef"
              v-model="query"
              class="command-input"
              type="text"
              spellcheck="false"
              autocomplete="off"
              :placeholder="terminalMode ? '输入命令，help 查看帮助…' : '搜索页面或指令… 输入 > 打开终端'"
              aria-label="搜索页面或输入命令"
              @keydown="onKeydown"
            />
            <kbd class="command-key">ESC</kbd>
          </div>

          <div v-if="terminalMode" class="terminal-body">
            <div class="terminal-head">// DARK TERMINAL · LOCAL ONLY</div>
            <div class="terminal-output" aria-live="polite">
              <p v-for="(line, index) in terminalLines" :key="index">{{ line || '\u00A0' }}</p>
            </div>
            <div class="terminal-foot">Enter 执行 · 清空输入后按退格退出终端</div>
          </div>

          <template v-else>
            <div class="command-list" role="listbox">
              <template v-for="(item, index) in visible" :key="item.id">
                <div v-if="index === 0 || visible[index - 1].group !== item.group" class="command-group">
                  {{ item.group }}
                </div>
                <button
                  class="command-item"
                  :class="{ selected: index === selected }"
                  role="option"
                  :aria-selected="index === selected"
                  @mouseenter="selected = index"
                  @click="execute(item)"
                >
                  <span class="command-icon"><AppIcon :name="item.icon" :size="15" /></span>
                  <span class="command-copy">
                    <strong>{{ item.label }}</strong>
                    <small>{{ item.hint }}</small>
                  </span>
                  <span v-if="index === selected" class="command-enter">ENTER</span>
                </button>
              </template>
              <div v-if="visible.length === 0" class="command-empty">
                没有匹配项。<span>输入 &gt; 进入暗终端</span>
              </div>
            </div>
            <footer class="command-footer">
              <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
              <span><kbd>Enter</kbd> 执行</span>
              <span><kbd>Esc</kbd> 关闭</span>
              <span class="command-secret">输入 <code>&gt;</code> 打开暗终端</span>
            </footer>
          </template>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.command-layer {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 9vh 16px 16px;
  background: rgba(0, 0, 0, 0.58);
  backdrop-filter: blur(3px);
}

.command-panel {
  width: min(580px, 100%);
  max-height: 76vh;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border: 1px solid var(--line-strong);
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.55);
  overflow: hidden;
}

.command-panel::before {
  content: '';
  display: block;
  height: 2px;
  background: linear-gradient(90deg, var(--brand), color-mix(in srgb, var(--brand) 20%, transparent) 60%, transparent);
}

.command-prompt-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 15px;
  border-bottom: 1px solid var(--line);
  background: var(--chrome);
}

.prompt-glyph {
  color: var(--brand);
  font: 700 15px/1 var(--font-mono);
}

.command-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--chrome-ink);
  font-size: 14px;
  line-height: 1.5;
}

.command-input::placeholder {
  color: var(--chrome-muted);
}

kbd {
  display: inline-block;
  padding: 1px 5px;
  border: 1px solid var(--line-strong);
  background: var(--surface-2);
  color: var(--muted);
  font: 500 10px/1.5 var(--font-mono);
}

.command-key {
  border-color: var(--chrome-line);
  background: transparent;
  color: var(--chrome-muted);
}

.command-list {
  flex: 1;
  overflow-y: auto;
  padding: 6px;
}

.command-group {
  padding: 10px 9px 4px;
  font: 600 9.5px/1.4 var(--font-mono);
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--faint);
}

.command-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 9px;
  border: 1px solid transparent;
  background: transparent;
  text-align: left;
  color: var(--ink-2);
  position: relative;
}

.command-item.selected {
  background: var(--brand-soft);
  border-color: color-mix(in srgb, var(--brand) 30%, transparent);
  color: var(--ink);
}

.command-item.selected::before {
  content: '';
  position: absolute;
  left: -1px;
  top: -1px;
  bottom: -1px;
  width: 2px;
  background: var(--brand);
}

.command-icon {
  flex: 0 0 auto;
  width: 27px;
  height: 27px;
  display: grid;
  place-items: center;
  border: 1px solid var(--line);
  background: var(--surface-2);
  color: var(--muted);
}

.command-item.selected .command-icon {
  color: var(--brand);
  border-color: color-mix(in srgb, var(--brand) 35%, transparent);
}

.command-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.command-copy strong {
  font-size: 13px;
  font-weight: 600;
  color: inherit;
}

.command-copy small {
  font: 500 10.5px/1.4 var(--font-mono);
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.command-enter {
  flex: 0 0 auto;
  font: 600 9px/1 var(--font-mono);
  letter-spacing: 0.08em;
  color: var(--brand);
}

.command-empty {
  padding: 34px 16px;
  text-align: center;
  font-size: 12.5px;
  color: var(--muted);
}

.command-empty span {
  display: block;
  margin-top: 6px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--faint);
}

.command-footer {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 8px 14px;
  border-top: 1px solid var(--line);
  background: var(--surface-2);
  font-size: 10.5px;
  color: var(--muted);
}

.command-footer span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.command-secret {
  margin-left: auto;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--faint);
}

.command-secret code {
  color: var(--accent);
}

.terminal-body {
  display: flex;
  flex-direction: column;
  background: var(--console-bg);
  color: var(--console-ink);
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.65;
  min-height: 0;
}

.terminal-head {
  padding: 8px 14px;
  border-bottom: 1px solid var(--chrome-line);
  font-size: 10px;
  letter-spacing: 0.12em;
  color: var(--console-dim);
}

.terminal-output {
  flex: 1;
  overflow-y: auto;
  padding: 12px 14px;
  max-height: 300px;
  min-height: 110px;
}

.terminal-output p {
  margin: 0 0 2px;
  white-space: pre-wrap;
  word-break: break-word;
}

.terminal-output p:first-child {
  color: var(--brand);
}

.terminal-foot {
  padding: 8px 14px;
  border-top: 1px solid var(--chrome-line);
  color: var(--console-dim);
  font-size: 10px;
}

.cp-enter-active,
.cp-leave-active {
  transition: opacity 140ms ease;
}

.cp-enter-active .command-panel,
.cp-leave-active .command-panel {
  transition: transform 140ms ease, opacity 140ms ease;
}

.cp-enter-from,
.cp-leave-to {
  opacity: 0;
}

.cp-enter-from .command-panel,
.cp-leave-to .command-panel {
  transform: translateY(-8px);
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .cp-enter-active,
  .cp-leave-active,
  .cp-enter-active .command-panel,
  .cp-leave-active .command-panel {
    transition: none;
  }
}
</style>
