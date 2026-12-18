<script setup lang="ts">
import { computed, ref } from 'vue'
import { createDiscreteApi } from 'naive-ui'
import * as api from '@/api'
import { useAppStore } from '@/stores/app'

const store = useAppStore()
const { message, dialog } = createDiscreteApi(['message', 'dialog'])
const busy = ref('')
const localLogs = ref('')

const dsh = computed(() => store.snapshot?.dsh)
const setup = computed(() => store.snapshot?.setup)
const cliOk = computed(() => Boolean(dsh.value?.cli))
const profileOk = computed(() => Boolean(dsh.value?.profileExists))
const installedCount = computed(() => dsh.value?.plugins.filter((p) => p.installed).length ?? 0)
const configuredCount = computed(() => dsh.value?.plugins.filter((p) => p.configured).length ?? 0)
const pluginsReady = computed(() =>
  Boolean(dsh.value && dsh.value.plugins.length > 0 && dsh.value.plugins.every((p) => p.installed)),
)
const configReady = computed(() =>
  Boolean(dsh.value && dsh.value.plugins.length > 0 && dsh.value.plugins.every((p) => p.configured)),
)
const canInstall = computed(() => cliOk.value && profileOk.value)
const running = computed(() => busy.value !== '' || setup.value?.phase === 'running')
const logs = computed(() => localLogs.value || (setup.value?.logs ?? []).join('\n'))

async function refresh() {
  busy.value = 'refresh'
  try {
    await api.refreshDsh()
    await store.refresh()
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    busy.value = ''
  }
}

async function installAll() {
  busy.value = 'install'
  localLogs.value = ''
  try {
    const result = await api.installDshPlugins()
    localLogs.value = result.logs.join('\n\n')
    if (result.ok) message.success(result.message)
    else message.error(result.message)
    await store.refresh()
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    busy.value = ''
  }
}

async function openGui() {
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
    content: '会关闭当前 DSH 窗口并重新启动 Desktop，正在进行的会话可能中断。',
    positiveText: '重启',
    negativeText: '取消',
    onPositiveClick: async () => {
      busy.value = 'restart'
      try {
        const result = await api.restartDsh()
        if (result.ok) message.success(result.message)
        else message.error(result.message)
        setTimeout(() => void store.refresh(), 3000)
      } catch (error) {
        message.error(error instanceof Error ? error.message : String(error))
      } finally {
        busy.value = ''
      }
    },
  })
}
</script>

<template>
  <n-card title="首次配置 / 环境体检" size="small">
    <template #header-extra>
      <n-button size="tiny" :loading="busy === 'refresh'" @click="refresh">重新检查</n-button>
    </template>
    <n-space vertical :size="12">
      <n-alert v-if="setup && setup.phase !== 'idle' && setup.phase !== 'done'" :type="setup.phase === 'failed' ? 'error' : 'info'">
        {{ setup.message }}
      </n-alert>
      <n-alert v-else-if="setup?.phase === 'done'" type="success" :show-icon="false">
        {{ setup.message }}
      </n-alert>
      <n-space vertical :size="6">
        <n-space align="center" :size="8" :wrap="true">
          <n-tag :type="cliOk ? 'success' : 'error'" size="small">1. dsh 命令</n-tag>
          <n-text depth="3" style="font-size: 12px">{{ dsh?.cli || '未找到，请在设置里手动填写' }}</n-text>
        </n-space>
        <n-space align="center" :size="8" :wrap="true">
          <n-tag :type="profileOk ? 'success' : 'error'" size="small">2. 配置目录</n-tag>
          <n-text depth="3" style="font-size: 12px">{{ dsh?.profileDir || '未检测' }}</n-text>
        </n-space>
        <n-space align="center" :size="8" :wrap="true">
          <n-tag :type="pluginsReady ? 'success' : 'warning'" size="small">3. 插件 {{ installedCount }}/{{ dsh?.plugins.length ?? 3 }}</n-tag>
          <n-text depth="3" style="font-size: 12px">
            {{ dsh?.plugins.map((p) => (p.installed ? '✓ ' : '✗ ') + p.id).join(' · ') }}
          </n-text>
        </n-space>
        <n-space align="center" :size="8" :wrap="true">
          <n-tag :type="configReady ? 'success' : 'warning'" size="small">4. 工作区配置 {{ configuredCount }}/{{ dsh?.plugins.length ?? 3 }}</n-tag>
          <n-text depth="3" style="font-size: 12px">安装或切换工作区后需要重启 DSH 才生效</n-text>
        </n-space>
      </n-space>
      <n-space :size="8" :wrap="true" align="center">
        <n-button
          type="primary"
          size="small"
          :loading="busy === 'install' || setup?.phase === 'running'"
          :disabled="!canInstall || running"
          @click="installAll"
        >
          {{ pluginsReady && configReady ? '重新检查并修复' : '一键安装并配置' }}
        </n-button>
        <n-button size="small" :disabled="!dsh?.cli" @click="openGui">打开 DSH 界面</n-button>
        <n-button size="small" :disabled="!dsh?.dshExeExists || running" @click="restartDsh">重启 DSH</n-button>
        <n-text v-if="!canInstall" depth="3" style="font-size: 12px">
          请先安装并启动一次 DSH，再点「重新检查」。
        </n-text>
      </n-space>
      <div v-if="logs" style="max-height: 220px; overflow: auto">
        <n-code :code="logs" word-wrap style="background: #101014; padding: 10px; border-radius: 6px" />
      </div>
    </n-space>
  </n-card>
</template>
