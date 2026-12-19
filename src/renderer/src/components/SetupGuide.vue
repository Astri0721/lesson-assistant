<script setup lang="ts">
import { computed, ref } from 'vue'
import { useDialog, useMessage } from 'naive-ui'
import * as api from '@/api'
import { useAppStore } from '@/stores/app'
import AppIcon from './AppIcon.vue'

const store = useAppStore()
const message = useMessage()
const dialog = useDialog()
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
const steps = computed(() => [
  {
    key: 'cli',
    label: 'dsh 命令',
    ok: cliOk.value,
    value: dsh.value?.cli || '未找到，可以在设置里手动填写',
  },
  {
    key: 'profile',
    label: '配置目录',
    ok: profileOk.value,
    value: dsh.value?.profileDir || '未检测',
  },
  {
    key: 'plugins',
    label: '插件',
    ok: pluginsReady.value,
    value: `${installedCount.value}/${dsh.value?.plugins.length ?? 4} 已安装`,
  },
  {
    key: 'config',
    label: '工作区配置',
    ok: configReady.value,
    value: `${configuredCount.value}/${dsh.value?.plugins.length ?? 4} 已写入 · 切换工作区后需重启 DSH`,
  },
])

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
  <section class="panel setup-guide">
    <div class="setup-head">
      <div>
        <span class="kicker">第一次使用</span>
        <h3>先和 DSH 打个照面</h3>
        <p>四个插件装好、工作区路径写进去，助手才能和 DSH 一起工作。</p>
      </div>
      <n-button size="small" :loading="busy === 'refresh'" @click="refresh">
        <template #icon><AppIcon name="refresh" :size="14" /></template>
        重新检查
      </n-button>
    </div>

    <div class="setup-steps">
      <div v-for="(step, index) in steps" :key="step.key" class="setup-step" :class="{ ok: step.ok }">
        <span class="setup-index">{{ index + 1 }}</span>
        <div class="setup-step-body">
          <span class="setup-label">
            {{ step.label }}
            <AppIcon v-if="step.ok" name="check" :size="13" />
          </span>
          <span class="setup-value mono">{{ step.value }}</span>
        </div>
      </div>
    </div>

    <div v-if="setup && setup.phase !== 'idle'" class="notice" :class="setup.phase === 'failed' ? 'error' : setup.phase === 'done' ? 'success' : 'info'">
      <AppIcon :name="setup.phase === 'failed' ? 'alert' : setup.phase === 'done' ? 'check' : 'clock'" :size="15" />
      <span>
        {{ setup.message }}
        <span v-if="setup.auto" class="setup-auto">（自动检查）</span>
      </span>
    </div>

    <div class="setup-actions">
      <n-button
        type="primary"
        size="small"
        :loading="busy === 'install' || setup?.phase === 'running'"
        :disabled="!canInstall || running"
        @click="installAll"
      >
        {{ pluginsReady && configReady ? '重新检查并修复' : '一键安装并配置' }}
      </n-button>
      <n-button size="small" :disabled="!dsh?.cli" @click="openGui">
        <template #icon><AppIcon name="external" :size="14" /></template>
        打开 DSH 界面
      </n-button>
      <n-button size="small" :disabled="!dsh?.dshExeExists || running" @click="restartDsh">重启 DSH</n-button>
      <span v-if="!canInstall" class="setup-hint">请先安装并启动一次 DSH，再点「重新检查」。</span>
    </div>

    <pre v-if="logs" class="code-block setup-log">{{ logs }}</pre>
  </section>
</template>

<style scoped>
.setup-guide {
  padding: var(--panel-pad);
  background:
    radial-gradient(100% 120% at 0% 0%, color-mix(in srgb, var(--brand) 9%, transparent), transparent 55%),
    var(--surface);
  border-color: color-mix(in srgb, var(--brand) 22%, var(--line));
}

.setup-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.setup-head h3 {
  margin: 5px 0 0;
  font: 600 17px/1.35 var(--font-display);
  color: var(--ink);
}

.setup-head p {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--muted);
}

.setup-steps {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 14px;
}

.setup-step {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 12px;
  border-radius: 2px;
  border: 1px solid var(--line);
  background: var(--surface-2);
  min-width: 0;
}

.setup-step.ok {
  border-color: color-mix(in srgb, var(--brand) 22%, transparent);
  background: var(--brand-soft);
}

.setup-index {
  width: 21px;
  height: 21px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 2px;
  background: var(--surface);
  border: 1px solid var(--line);
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
}

.setup-step.ok .setup-index {
  color: var(--brand-strong);
  border-color: transparent;
}

.setup-step-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.setup-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink);
}

.setup-label svg {
  color: var(--brand);
}

.setup-value {
  font-size: 11px;
  line-height: 1.5;
}

.setup-auto {
  opacity: 0.7;
}

.setup-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 16px;
}

.setup-hint {
  font-size: 12px;
  color: var(--muted);
}

.setup-log {
  margin-top: 14px;
}

.notice {
  margin-top: 14px;
}

@media (max-width: 760px) {
  .setup-steps {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
