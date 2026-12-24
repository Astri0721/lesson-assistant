import { computed, nextTick, shallowRef } from 'vue'
import { useMessage } from 'naive-ui'
import { useAppStore } from '@/stores/app'
import * as api from '@/api'

const pending = shallowRef(false)
const failure = shallowRef('')
const retryOpen = shallowRef(false)
const locating = shallowRef(false)

export function useDshActions() {
  const store = useAppStore()
  const message = useMessage()
  const env = computed(() => store.snapshot?.dsh)
  const label = computed(() => env.value?.mode === 'desktop' ? '打开 DSH Desktop'
    : env.value?.mode === 'web' ? '打开 DSH Web' : '选择 DSH 环境')
  const status = computed(() => {
    const d = env.value
    if (!d || d.mode === 'choose') return '请选择 DSH 环境'
    const bridge = store.snapshot?.engine.fresh ? '插件已就绪' : '未收到当前环境心跳'
    if (d.mode === 'web') return 'DSH Web · ' + bridge
    const process = d.desktopRunning == null ? '进程状态未知' : d.desktopRunning ? '正在运行' : '未运行'
    return 'Desktop · ' + (d.dshExeExists ? '已安装 · ' + process : '未找到程序') + ' · ' + bridge
  })

  async function settings() {
    locating.value = true
    store.activeTab = 'settings'
    await nextTick()
    const form = document.getElementById('dsh-paths')
    if (form) {
      form.scrollIntoView({ block: 'center' })
      locating.value = false
    }
  }

  async function request(open: boolean) {
    if (pending.value) return
    failure.value = ''
    if (env.value?.mode === 'choose') return settings()
    pending.value = true
    retryOpen.value = open
    try {
      const result = await (open ? api.openDshGui() : api.startEngine())
      if (!result.ok) failure.value = result.message || '无法连接 DSH'
      else if (result.message) message.success(result.message)
      await store.refresh()
    } catch (error) {
      failure.value = error instanceof Error ? error.message : String(error)
    } finally {
      pending.value = false
    }
  }
  return {
    pending, failure, label, status, locating, settings,
    openDsh: () => request(true), startEngine: () => request(false), retry: () => request(retryOpen.value),
  }
}
