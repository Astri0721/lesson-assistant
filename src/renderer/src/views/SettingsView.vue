<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createDiscreteApi } from 'naive-ui'
import * as api from '@/api'
import { useAppStore } from '@/stores/app'
import type { AppSettings, ConfigSyncResult, DshEnvStatus } from '@/types'

const store = useAppStore()
const { message, dialog } = createDiscreteApi(['message', 'dialog'])

const envRows = computed(() => {
  const env = store.snapshot?.env
  return [
    { label: '工作区', value: env?.outputDir?.replace(/[\\/]知识地图$/u, '') ?? '' },
    { label: '知识地图 / 输出目录', value: env?.outputDir ?? '' },
    { label: '手册源目录', value: env?.manualsDir ?? '' },
    { label: '笔记中心', value: env?.notesDir ?? '' },
    { label: 'DSH 界面', value: env?.dshGui ?? '' },
  ]
})

const engineJson = computed(() => {
  const raw = store.snapshot?.engine.raw
  return raw ? JSON.stringify(raw, null, 2) : '（引擎未上报心跳：桥接插件未加载或 DSH 未启动）'
})

const logText = computed(() => store.logLines.join('\n') || '（空）')

const dsh = ref<DshEnvStatus | null>(null)
const dshLoading = ref(false)
const installing = ref('')
const installLogs = ref('')
const settings = ref<AppSettings>({
  workspaceDir: '',
  dshExe: '',
  dshCli: '',
  dshGui: '',
  dshProfile: 'web',
})
const savingSettings = ref(false)
const configResult = ref<ConfigSyncResult | null>(null)
let logTimer: number | null = null

watch(
  () => store.snapshot?.dsh,
  (status) => {
    if (status) dsh.value = status
  },
  { immediate: true },
)

function handleConfigResult(config?: ConfigSyncResult | null) {
  if (!config) return
  configResult.value = config
  if (!config.ok) message.error(config.message)
  else if (config.changed) message.success(config.message)
  else message.info(config.message)
}

async function loadDsh(recheck = false) {
  dshLoading.value = true
  try {
    const result = recheck ? await api.refreshDsh() : await api.getDshStatus()
    dsh.value = result.status
    if (recheck) await store.refresh()
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    dshLoading.value = false
  }
}

async function loadSettings() {
  try {
    const result = await api.getSettings()
    settings.value = { ...settings.value, ...(result.settings as unknown as AppSettings) }
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

async function saveSettings() {
  savingSettings.value = true
  try {
    const result = await api.saveSettings({ ...settings.value })
    settings.value = { ...settings.value, ...(result.settings as unknown as AppSettings) }
    message.success('设置已保存')
    handleConfigResult(result.config)
    await loadDsh(true)
    await store.refresh()
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    savingSettings.value = false
  }
}

async function pickWorkspace() {
  try {
    const result = await api.pickWorkspace()
    if (!result.ok) return
    if (result.workspaceDir) settings.value.workspaceDir = result.workspaceDir
    message.success('工作区已切换')
    handleConfigResult(result.config)
    await loadDsh(true)
    await store.refresh()
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

async function installAll() {
  installing.value = 'all'
  installLogs.value = ''
  try {
    const result = await api.installDshPlugins()
    installLogs.value = result.logs.join('\n\n')
    if (result.ok) message.success(result.message)
    else message.error(result.message)
    await loadDsh(true)
    await store.refresh()
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    installing.value = ''
  }
}

async function installOne(key: string) {
  installing.value = key
  installLogs.value = ''
  try {
    const result = await api.installDshPlugin(key)
    installLogs.value = result.logs.join('\n\n')
    if (result.ok) message.success(result.message)
    else message.error(result.message)
    await loadDsh(true)
    await store.refresh()
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    installing.value = ''
  }
}

async function applyConfig() {
  installing.value = 'config'
  try {
    const result = await api.applyDshConfig()
    handleConfigResult(result)
    await loadDsh(true)
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    installing.value = ''
  }
}

async function openWorkspace() {
  try {
    const result = await api.openWorkspace()
    if (!result.ok) message.error(result.error ?? '打开失败')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

async function openDshGui() {
  try {
    const result = await api.openDshGui()
    if (!result.ok) message.error(result.message ?? '无法打开 DSH 界面')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

function restartDsh() {
  dialog.warning({
    title: '重启 DSH？',
    content: '会关闭当前 DSH Desktop 并重新启动，正在进行的会话可能中断。',
    positiveText: '重启',
    negativeText: '取消',
    onPositiveClick: async () => {
      installing.value = 'restart'
      try {
        const result = await api.restartDsh()
        if (result.ok) message.success(result.message)
        else message.error(result.message)
        setTimeout(() => void loadDsh(true), 3000)
      } catch (error) {
        message.error(error instanceof Error ? error.message : String(error))
      } finally {
        installing.value = ''
      }
    },
  })
}

async function toggleControl(key: 'deliverEnabled' | 'serialization', value: boolean) {
  try {
    await store.setControl({ [key]: value })
    if (key === 'deliverEnabled') {
      message.success(value ? '已开启：新笔记会自动投递到新会话' : '已关闭：新笔记只写入手册，不自动投递')
    } else {
      message.success(value ? '已开启串行保护：保存/导入前会先暂停引擎' : '已关闭串行保护：引擎未暂停时也允许保存/导入')
    }
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

const allReady = computed(() =>
  Boolean(dsh.value && dsh.value.plugins.length > 0 && dsh.value.plugins.every((p) => p.installed && p.configured)),
)
const setupInfo = computed(() => store.snapshot?.setup)

onMounted(() => {
  void store.loadLogs('poll')
  void loadSettings()
  void loadDsh()
  logTimer = window.setInterval(() => {
    if (store.activeTab === 'settings') void store.loadLogs(store.logKind)
  }, 3000)
})
onBeforeUnmount(() => {
  if (logTimer !== null) {
    window.clearInterval(logTimer)
    logTimer = null
  }
})
watch(
  () => store.logKind,
  (kind) => {
    void store.loadLogs(kind)
  },
)
</script>

<template>
  <n-space vertical :size="16" style="padding: 18px 0">
    <n-card title="设置与环境" size="small">
      <template #header-extra>
        <n-space :size="8">
          <n-button size="small" @click="openWorkspace">打开工作区</n-button>
          <n-button size="small" @click="pickWorkspace">选择工作区</n-button>
        </n-space>
      </template>
      <n-descriptions :column="1" size="small" bordered>
        <n-descriptions-item v-for="row in envRows" :key="row.label" :label="row.label">
          <n-text style="font-family: Consolas, monospace; font-size: 12px">{{ row.value }}</n-text>
        </n-descriptions-item>
      </n-descriptions>
    </n-card>

    <n-card title="DSH 环境与插件" size="small">
      <template #header-extra>
        <n-space :size="8" :wrap="true">
          <n-button size="small" :loading="dshLoading" @click="loadDsh(true)">重新检查</n-button>
          <n-button size="small" :disabled="!dsh?.cli" @click="openDshGui">打开 DSH 界面</n-button>
          <n-button size="small" :disabled="!dsh?.dshExeExists || installing !== ''" @click="restartDsh">重启 DSH</n-button>
          <n-button size="small" @click="applyConfig" :loading="installing === 'config'">仅写入插件配置</n-button>
          <n-button
            size="small"
            type="primary"
            :loading="installing === 'all'"
            :disabled="!dsh?.cli || !dsh?.profileExists || installing !== ''"
            @click="installAll"
          >
            {{ allReady ? '重新检查并修复' : '一键安装并配置插件' }}
          </n-button>
        </n-space>
      </template>
      <n-space vertical :size="12">
        <n-alert v-if="setupInfo && setupInfo.phase !== 'idle'" :type="setupInfo.phase === 'failed' ? 'error' : setupInfo.phase === 'running' ? 'info' : 'success'" :show-icon="false">
          {{ setupInfo.message }}
          <span v-if="setupInfo.auto" style="opacity: 0.7">（自动检查）</span>
        </n-alert>
        <n-alert v-if="configResult" :type="configResult.ok ? 'success' : 'error'" :show-icon="false">
          {{ configResult.message }}
          <span v-if="configResult.backup"> · 原配置已备份到 {{ configResult.backup }}</span>
        </n-alert>
        <n-alert v-if="dsh" :type="dsh.cli && dsh.profileExists ? 'success' : 'warning'" :show-icon="true">
          <template v-if="dsh.cli && dsh.profileExists">
            DSH 已找到，配置目录：{{ dsh.profileDir }}。安装或更新插件后，请重启 DSH 使其生效。
          </template>
          <template v-else>
            未完整识别 DSH：{{ dsh.cli ? '缺少配置目录 ' + dsh.profileDir : '未找到 dsh 命令' }}。可在下方手动填写 dsh 路径。
          </template>
        </n-alert>
        <n-descriptions v-if="dsh" :column="1" size="small" bordered>
          <n-descriptions-item label="dsh 命令">
            <n-text style="font-family: Consolas, monospace; font-size: 12px">{{ dsh.cli ?? '（未找到）' }}</n-text>
          </n-descriptions-item>
          <n-descriptions-item label="DSH 程序">
            <n-text style="font-family: Consolas, monospace; font-size: 12px">{{ dsh.dshExe ?? '（未找到）' }}</n-text>
          </n-descriptions-item>
          <n-descriptions-item label="Profile / 配置目录">
            <n-text style="font-family: Consolas, monospace; font-size: 12px">
              {{ dsh.profile }} → {{ dsh.profileDir }}
            </n-text>
          </n-descriptions-item>
          <n-descriptions-item label="Word 生成">
            纯 JavaScript 生成（不需要 Python）
          </n-descriptions-item>
        </n-descriptions>

        <n-space v-if="dsh" vertical :size="8">
          <n-space v-for="plugin in dsh.plugins" :key="plugin.key" align="center" :size="10" :wrap="true">
            <n-text style="min-width: 260px">{{ plugin.name }}</n-text>
            <n-tag v-if="plugin.installed" type="success" size="small">已安装 {{ plugin.version }}</n-tag>
            <n-tag v-else type="warning" size="small">未安装</n-tag>
            <n-tag v-if="plugin.bundleListed" type="info" size="small">bundle 已启用</n-tag>
            <n-tag v-if="plugin.configured" type="info" size="small">配置已写入</n-tag>
            <n-tag v-else type="warning" size="small">配置待写入</n-tag>
            <n-button
              size="tiny"
              :loading="installing === plugin.key"
              :disabled="installing !== '' || !dsh.cli"
              @click="installOne(plugin.key)"
            >
              {{ plugin.installed ? '重装 / 更新' : '安装' }}
            </n-button>
          </n-space>
        </n-space>

        <n-code
          v-if="installLogs"
          :code="installLogs"
          word-wrap
          style="max-height: 260px; background: #101014; padding: 10px; border-radius: 6px"
        />
      </n-space>
    </n-card>

    <n-card title="引擎行为" size="small">
      <n-space vertical :size="14">
        <n-space align="center" justify="space-between" :wrap="true">
          <div>
            <n-text>自动投递到新会话</n-text>
            <br />
            <n-text depth="3" style="font-size: 12px">关闭后笔记只写入手册和笔记中心，不会自动在 DSH 里新建会话。</n-text>
          </div>
          <n-switch
            :value="store.control?.deliverEnabled ?? true"
            @update:value="(value: boolean) => toggleControl('deliverEnabled', value)"
          />
        </n-space>
        <n-space align="center" justify="space-between" :wrap="true">
          <div>
            <n-text>串行保护</n-text>
            <br />
            <n-text depth="3" style="font-size: 12px">保存笔记、改学科或导入前先让引擎暂停，避免和插件同时写入手册。</n-text>
          </div>
          <n-switch
            :value="store.control?.serialization ?? true"
            @update:value="(value: boolean) => toggleControl('serialization', value)"
          />
        </n-space>
      </n-space>
    </n-card>

    <n-card title="路径设置" size="small">
      <n-space vertical :size="10">
        <n-space align="center" :size="10">
          <n-text style="width: 110px">工作区目录</n-text>
          <n-input :value="settings.workspaceDir" readonly style="flex: 1" />
          <n-button size="small" @click="pickWorkspace">浏览…</n-button>
        </n-space>
        <n-space align="center" :size="10">
          <n-text style="width: 110px">dsh 命令</n-text>
          <n-input v-model:value="settings.dshCli" placeholder="留空自动检测（如 C:\Users\you\AppData\Local\pnpm\dsh.ps1）" />
        </n-space>
        <n-space align="center" :size="10">
          <n-text style="width: 110px">DSH 程序</n-text>
          <n-input v-model:value="settings.dshExe" placeholder="留空自动检测 DSH Desktop.exe" />
        </n-space>
        <n-space align="center" :size="10">
          <n-text style="width: 110px">DSH 界面</n-text>
          <n-input v-model:value="settings.dshGui" placeholder="http://127.0.0.1:3080" />
        </n-space>
        <n-space align="center" :size="10">
          <n-text style="width: 110px">DSH profile</n-text>
          <n-input v-model:value="settings.dshProfile" placeholder="web" style="max-width: 200px" />
        </n-space>
        <n-space>
          <n-button type="primary" size="small" :loading="savingSettings" @click="saveSettings">保存设置</n-button>
        </n-space>
      </n-space>
    </n-card>

    <n-card title="引擎快照（.state/engine.json，由桥接插件每 5s 写入）" size="small">
      <n-code :code="engineJson" language="json" word-wrap style="max-height: 320px" />
    </n-card>

    <n-card title="日志" size="small">
      <template #header-extra>
        <n-radio-group v-model:value="store.logKind" size="small">
          <n-radio-button value="poll">poll.log</n-radio-button>
          <n-radio-button value="delivery">delivery.log</n-radio-button>
          <n-radio-button value="engine">engine.json</n-radio-button>
          <n-radio-button value="app">app.log</n-radio-button>
        </n-radio-group>
      </template>
      <n-log :log="logText" :font-size="12" style="height: 360px" />
    </n-card>
  </n-space>
</template>
