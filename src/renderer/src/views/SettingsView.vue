<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { createDiscreteApi } from 'naive-ui'
import * as api from '@/api'
import { useAppStore } from '@/stores/app'
import type { AppSettings, DshEnvStatus } from '@/types'

const store = useAppStore()
const { message } = createDiscreteApi(['message'])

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

async function loadDsh() {
  dshLoading.value = true
  try {
    const result = await api.getDshStatus()
    dsh.value = result.status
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
    await loadDsh()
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
    await loadDsh()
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
    await loadDsh()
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
    if (result.ok) message.success(result.message)
    else message.error(result.message)
    await loadDsh()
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

const allReady = computed(() =>
  Boolean(dsh.value && dsh.value.plugins.every((p) => p.installed && p.configured)),
)

onMounted(() => {
  void store.loadLogs('poll')
  void loadSettings()
  void loadDsh()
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
        <n-space :size="8">
          <n-button size="small" :loading="dshLoading" @click="loadDsh">刷新</n-button>
          <n-button size="small" @click="applyConfig" :loading="installing === 'config'">仅写入插件配置</n-button>
          <n-button
            size="small"
            type="primary"
            :loading="installing === 'all'"
            :disabled="allReady || !dsh?.cli"
            @click="installAll"
          >
            {{ allReady ? '插件与配置已就绪' : '一键安装并配置插件' }}
          </n-button>
        </n-space>
      </template>
      <n-space vertical :size="12">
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
