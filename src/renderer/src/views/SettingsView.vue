<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useDialog, useMessage } from 'naive-ui'
import * as api from '@/api'
import { useAppStore } from '@/stores/app'
import { useTheme } from '@/composables/useTheme'
import type { AppSettings, ConfigSyncResult, DshEnvStatus } from '@/types'
import { defaultSettings } from '@/types'
import type { AppAppearance } from '@shared/settings'
import type { PluginKey } from '@shared/ipc'
import AppIcon from '@/components/AppIcon.vue'
import SetupNotice from '@/components/SetupNotice.vue'

const store = useAppStore()
const message = useMessage()
const dialog = useDialog()
const { appearance } = useTheme()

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

const dsh = ref<DshEnvStatus | null>(null)
const dshLoading = ref(false)
const installing = ref('')
const setupBusy = computed(() => installing.value !== '' || store.snapshot?.setup?.phase === 'running')
const settings = ref<AppSettings>(defaultSettings(''))
const savingSettings = ref(false)
const testingNotification = ref(false)
const configResult = ref<ConfigSyncResult | null>(null)
const backingUp = ref(false)
const restoring = ref(false)
const backupNote = ref('')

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
    settings.value = result.settings
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

async function saveSettings() {
  savingSettings.value = true
  try {
    const result = await api.saveSettings({
      dshMode: settings.value.dshMode,
      dshExe: settings.value.dshExe,
      dshCli: settings.value.dshCli,
      dshGui: settings.value.dshGui,
      dshProfile: settings.value.dshProfile,
      notificationsEnabled: settings.value.notificationsEnabled,
    })
    settings.value = result.settings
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
  if (setupBusy.value) return
  installing.value = 'all'
  try {
    const result = await api.installDshPlugins()
    if (result.ok) message.success(result.message)
    await loadDsh(true)
    await store.refresh()
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    installing.value = ''
  }
}

async function installOne(key: PluginKey) {
  if (setupBusy.value) return
  installing.value = key
  try {
    const result = await api.installDshPlugin(key)
    if (result.ok) message.success(result.message)
    await loadDsh(true)
    await store.refresh()
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    installing.value = ''
  }
}

async function rollbackOne(key: PluginKey, label: string, version: string | null) {
  if (!version) return
  dialog.warning({
    title: '回滚插件版本？',
    content: `${label} 将回滚到 ${version}。回滚后会写入插件配置，需要重启 DSH 才会生效。`,
    positiveText: '回滚',
    negativeText: '取消',
    onPositiveClick: async () => {
      if (setupBusy.value) return
      installing.value = `rollback:${key}`
      try {
        const result = await api.rollbackDshPlugin(key)
        if (result.ok) message.success(result.message)
        await loadDsh(true)
        await store.refresh()
      } catch (error) {
        message.error(error instanceof Error ? error.message : String(error))
      } finally {
        installing.value = ''
      }
    },
  })
}

function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

async function backupNow() {
  backingUp.value = true
  try {
    const result = await api.createBackup()
    if (result.canceled) return
    if (result.ok) {
      backupNote.value = `备份已保存：${result.path ?? ''}（${result.files ?? 0} 个文件，${formatBytes(result.bytes)}）`
      message.success('备份完成')
    } else {
      message.error(result.message ?? '备份失败')
    }
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    backingUp.value = false
  }
}

async function restoreNow() {
  restoring.value = true
  try {
    const result = await api.restoreBackup()
    if (result.canceled) return
    if (result.ok) {
      backupNote.value =
        `已恢复 ${result.files ?? 0} 个文件` +
        (result.safetyBackup ? `；恢复前的数据已另存到：${result.safetyBackup}` : '')
      message.success(result.message ?? '恢复完成')
      await loadSettings()
      await loadDsh(true)
      await store.refresh()
    } else {
      message.error(result.message ?? '恢复失败')
    }
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    restoring.value = false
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
      message.success(value ? '已开启串行保护：保存 / 导入前会先暂停引擎' : '已关闭串行保护：引擎未暂停时也允许保存 / 导入')
    }
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

async function toggleNotifications(value: boolean) {
  try {
    const result = await api.saveSettings({ notificationsEnabled: value })
    settings.value = result.settings
    message.success(value ? '已开启桌面通知' : '已关闭桌面通知')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
    await loadSettings()
  }
}

async function updateAppearance(patch: Partial<AppAppearance>) {
  try {
    await store.saveAppearance(patch)
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  }
}

async function testNotification() {
  testingNotification.value = true
  try {
    const result = await api.testNotification()
    message[result.ok ? 'success' : 'error'](result.message ?? result.error ?? '操作完成')
  } catch (error) {
    message.error(error instanceof Error ? error.message : String(error))
  } finally {
    testingNotification.value = false
  }
}

const allReady = computed(() =>
  Boolean(dsh.value && dsh.value.plugins.length > 0 && dsh.value.plugins.every((plugin) => plugin.installed && plugin.configured)),
)

onMounted(() => {
  void loadSettings()
  void loadDsh()
})
</script>

<template>
  <div class="settings-layout">
    <div class="settings-main">
      <section class="panel">
        <div class="panel-head">
          <div>
            <h3>工作区与环境</h3>
            <p>助手看课、记笔记都写在这几个目录里。</p>
          </div>
          <div class="panel-actions">
            <n-button size="small" @click="openWorkspace">
              <template #icon><AppIcon name="folder" :size="14" /></template>
              打开工作区
            </n-button>
            <n-button size="small" @click="pickWorkspace">选择工作区</n-button>
          </div>
        </div>
        <dl class="kv-list">
          <div v-for="row in envRows" :key="row.label" class="kv-row">
            <dt>{{ row.label }}</dt>
            <dd class="mono">{{ row.value || '—' }}</dd>
          </div>
        </dl>
      </section>

      <section class="panel backup-panel">
        <div class="panel-head">
          <div>
            <h3>备份与恢复</h3>
            <p>把知识地图、笔记中心、复习资料打包成一个 zip；恢复前会自动把当前数据另存一份。</p>
          </div>
          <div class="panel-actions">
            <n-button size="small" :loading="backingUp" :disabled="restoring" @click="backupNow">
              <template #icon><AppIcon name="import" :size="14" /></template>
              备份到文件
            </n-button>
            <n-button size="small" :loading="restoring" :disabled="backingUp" @click="restoreNow">
              <template #icon><AppIcon name="upload" :size="14" /></template>
              从备份恢复
            </n-button>
          </div>
        </div>
        <div v-if="backupNote" class="notice info backup-note">
          <AppIcon name="check" :size="15" />
          <span class="mono">{{ backupNote }}</span>
        </div>
        <p class="backup-hint">备份不包含正在处理中的临时任务和原始文件本身，恢复后会重新扫描三个数据目录。</p>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h3>DSH 环境与插件</h3>
            <p>安装或更新插件后，需要重启 DSH 才会生效。</p>
            <p v-if="dsh && !dsh.dshExeExists">未找到 DSH Desktop，无法自动重启。请退出并重新启动 DSH 或重启命令行服务，再点「重新检测」。</p>
          </div>
          <div class="panel-actions">
            <n-button size="small" :loading="dshLoading" @click="loadDsh(true)">重新检测</n-button>
            <n-button size="small" :disabled="!dsh?.cli" @click="openDshGui">打开 DSH 界面</n-button>
            <n-button size="small" :disabled="!dsh?.dshExeExists || setupBusy" @click="restartDsh">重启 DSH</n-button>
            <n-button size="small" :disabled="setupBusy" :loading="installing === 'config'" @click="applyConfig">仅写入插件配置</n-button>
            <n-button
              size="small"
              type="primary"
              :loading="installing === 'all'"
              :disabled="!dsh?.cli || !dsh?.profileExists || setupBusy"
              @click="installAll"
            >
              {{ allReady ? '重新检查并修复' : '一键安装并配置插件' }}
            </n-button>
          </div>
        </div>

        <div class="settings-notices">
          <SetupNotice />
          <div v-if="configResult" class="notice" :class="configResult.ok ? 'success' : 'error'">
            <AppIcon :name="configResult.ok ? 'check' : 'alert'" :size="15" />
            <span>{{ configResult.message }}<span v-if="configResult.backup"> · 原配置已备份到 <span class="mono">{{ configResult.backup }}</span></span></span>
          </div>
          <div v-if="dsh" class="notice" :class="dsh.issue ? 'warn' : 'success'">
            <AppIcon :name="dsh.issue ? 'alert' : 'check'" :size="15" />
            <span v-if="!dsh.issue">已选择 {{ dsh.mode === 'desktop' ? 'DSH Desktop' : 'DSH Web / CLI' }}，配置目录：<span class="mono">{{ dsh.profileDir }}</span></span>
            <span v-else>{{ dsh.issue }} 可以在下面选择运行环境或填写路径。</span>
          </div>
        </div>

        <dl v-if="dsh" class="kv-list">
          <div class="kv-row">
            <dt>dsh 命令</dt>
            <dd class="mono">{{ dsh.cli ?? '（未找到）' }}</dd>
          </div>
          <div class="kv-row">
            <dt>DSH 程序</dt>
            <dd class="mono">{{ dsh.dshExe ?? '（未找到）' }}</dd>
          </div>
          <div class="kv-row">
            <dt>Profile / 配置目录</dt>
            <dd class="mono">{{ dsh.profile }} → {{ dsh.profileDir }}</dd>
          </div>
          <div class="kv-row">
            <dt>Word 生成</dt>
            <dd>纯 JavaScript 生成，不需要 Python</dd>
          </div>
        </dl>

        <div v-if="dsh" class="plugin-list">
          <div v-for="plugin in dsh.plugins" :key="plugin.key" class="plugin-row" :class="{ missing: !plugin.installed }">
            <div class="plugin-main">
              <span class="plugin-name">{{ plugin.name }}</span>
              <span class="plugin-id mono">{{ plugin.id }}</span>
            </div>
            <div class="plugin-tags">
              <span class="plugin-badge" :class="plugin.installed ? 'ok' : 'warn'">{{ plugin.installed ? '已安装 ' + plugin.version : '未安装' }}</span>
              <span v-if="plugin.missingFiles.length" class="plugin-badge warn">内置资源不完整</span>
              <span v-else-if="plugin.temporaryLink || plugin.installedMissing.length" class="plugin-badge warn">需修复</span>
              <span v-else-if="plugin.updateAvailable" class="plugin-badge info">可更新 {{ plugin.availableVersion }}</span>
              <span class="plugin-badge" :class="plugin.configured ? 'info' : 'warn'">{{ plugin.configured ? '配置已写入' : '配置待写入' }}</span>
              <span v-if="plugin.bundleListed" class="plugin-badge info">bundle 已启用</span>
            </div>
            <div class="plugin-actions">
              <n-button
                v-if="plugin.rollbackVersion"
                size="tiny"
                :loading="installing === `rollback:${plugin.key}`"
                :disabled="setupBusy || !dsh.cli"
                @click="rollbackOne(plugin.key as PluginKey, plugin.name, plugin.rollbackVersion)"
              >
                回滚 {{ plugin.rollbackVersion }}
              </n-button>
              <n-button
                size="tiny"
                :loading="installing === plugin.key"
                :disabled="setupBusy || !dsh.cli || (!!plugin.missingFiles.length && ['course-notes', 'study-notes'].includes(plugin.key))"
                @click="installOne(plugin.key as PluginKey)"
              >
                {{ plugin.temporaryLink || plugin.installedMissing.length ? '修复' : plugin.installed ? (plugin.updateAvailable ? '更新' : '重装') : '安装' }}
              </n-button>
            </div>
          </div>
        </div>

      </section>
    </div>

    <aside class="settings-side">
      <section class="panel appearance-panel">
        <div class="panel-head compact">
          <div>
            <h3>外观</h3>
            <p>切换后立即生效，并保存在本机设置里。</p>
          </div>
        </div>
        <div class="appearance-list">
          <div class="appearance-row">
            <div>
              <span class="behavior-title">主题</span>
              <p>深色是默认的战术终端配色；浅色是纸稿主题。</p>
            </div>
            <div class="segmented" role="group" aria-label="主题">
              <button
                type="button"
                :class="{ active: appearance.theme === 'dark' }"
                :aria-pressed="appearance.theme === 'dark'"
                @click="updateAppearance({ theme: 'dark' })"
              >
                深色
              </button>
              <button
                type="button"
                :class="{ active: appearance.theme === 'light' }"
                :aria-pressed="appearance.theme === 'light'"
                @click="updateAppearance({ theme: 'light' })"
              >
                浅色
              </button>
            </div>
          </div>
          <div class="appearance-row">
            <div>
              <span class="behavior-title">信息密度</span>
              <p>紧凑更适合小窗口；舒适留白更多。</p>
            </div>
            <div class="segmented" role="group" aria-label="信息密度">
              <button
                type="button"
                :class="{ active: appearance.density === 'compact' }"
                :aria-pressed="appearance.density === 'compact'"
                @click="updateAppearance({ density: 'compact' })"
              >
                紧凑
              </button>
              <button
                type="button"
                :class="{ active: appearance.density === 'comfortable' }"
                :aria-pressed="appearance.density === 'comfortable'"
                @click="updateAppearance({ density: 'comfortable' })"
              >
                舒适
              </button>
            </div>
          </div>
          <div class="appearance-row">
            <div>
              <span class="behavior-title">终端效果</span>
              <p>启动自检、状态呼吸灯和命令面板里的小彩蛋。</p>
            </div>
            <n-switch
              :value="appearance.terminalEffects"
              @update:value="(value: boolean) => updateAppearance({ terminalEffects: value })"
            />
          </div>
          <div class="appearance-row">
            <div>
              <span class="behavior-title">收起侧边栏</span>
              <p>只保留图标，给内容多留一点空间（Ctrl+B）。</p>
            </div>
            <n-switch
              :value="appearance.sidebarCollapsed"
              @update:value="(value: boolean) => updateAppearance({ sidebarCollapsed: value })"
            />
          </div>
        </div>
        <div class="appearance-foot">
          按 <kbd>Ctrl K</kbd> 打开命令面板；输入 <code>&gt;</code> 进入暗终端，试试 <code>help</code>。
        </div>
      </section>

      <section class="panel">
        <div class="panel-head compact">
          <h3>引擎行为</h3>
        </div>
        <div class="behavior-list">
          <div class="behavior-row">
            <div>
              <span class="behavior-title">自动投递到新会话</span>
              <p>关闭后笔记只写入手册和笔记中心，不会自动在 DSH 里新建会话。</p>
            </div>
            <n-switch :value="store.control?.deliverEnabled ?? true" @update:value="(value: boolean) => toggleControl('deliverEnabled', value)" />
          </div>
          <div class="behavior-row">
            <div>
              <span class="behavior-title">串行保护</span>
              <p>保存笔记、改学科或导入前先让引擎暂停，避免和插件同时写入手册。</p>
            </div>
            <n-switch :value="store.control?.serialization ?? true" @update:value="(value: boolean) => toggleControl('serialization', value)" />
          </div>
          <div class="behavior-row">
            <div>
              <span class="behavior-title">桌面通知</span>
              <p>新笔记生成、投递结果和批量导入完成时，在系统右下角提醒你。</p>
            </div>
            <n-switch :value="settings.notificationsEnabled" @update:value="toggleNotifications" />
          </div>
        </div>
        <div class="behavior-test">
          <n-button size="small" :loading="testingNotification" :disabled="!settings.notificationsEnabled" @click="testNotification">
            发送测试通知
          </n-button>
          <span>点一下，确认通知能弹出来。</span>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head compact">
          <h3>路径设置</h3>
        </div>
        <div class="form-stack">
          <label class="form-field">
            <span>DSH 环境</span>
            <n-select v-model:value="settings.dshMode" :options="[
              { label: '自动识别', value: 'auto' },
              { label: 'DSH Desktop', value: 'desktop' },
              { label: 'DSH Web / CLI', value: 'web' },
            ]" />
          </label>
          <label class="form-field">
            <span>工作区目录</span>
            <div class="input-row">
              <n-input :value="settings.workspaceDir" readonly />
              <n-button size="small" @click="pickWorkspace">浏览…</n-button>
            </div>
          </label>
          <label class="form-field">
            <span>dsh 命令</span>
            <n-input v-model:value="settings.dshCli" placeholder="留空自动检测" />
          </label>
          <label class="form-field">
            <span>DSH 程序</span>
            <n-input v-model:value="settings.dshExe" placeholder="留空自动检测 DSH Desktop.exe" />
          </label>
          <label class="form-field">
            <span>DSH 界面</span>
            <n-input v-model:value="settings.dshGui" placeholder="http://127.0.0.1:3080" />
          </label>
          <label class="form-field">
            <span>DSH profile</span>
            <n-input v-model:value="settings.dshProfile" placeholder="web" />
          </label>
          <n-button type="primary" size="small" :loading="savingSettings" @click="saveSettings">保存设置</n-button>
        </div>
      </section>

      <section class="panel snapshot-panel">
        <details>
          <summary>
            <span>引擎快照</span>
            <small>.state/engine.json · 桥接每 5 秒写入</small>
          </summary>
          <pre class="code-block">{{ engineJson }}</pre>
        </details>
      </section>
    </aside>
  </div>
</template>

<style scoped>
.settings-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.18fr) minmax(320px, 0.82fr);
  gap: var(--stack-gap);
  align-items: start;
}

.settings-main,
.settings-side {
  display: flex;
  flex-direction: column;
  gap: var(--stack-gap);
  min-width: 0;
}

.settings-main .panel,
.settings-side .panel {
  padding: var(--panel-pad);
}

.kv-list {
  margin: 0;
  display: flex;
  flex-direction: column;
}

.kv-row {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  gap: 12px;
  align-items: baseline;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
}

.kv-row:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.kv-row dt {
  font-size: 11.5px;
  color: var(--muted);
}

.kv-row dd {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--ink-2);
}

.settings-notices {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 13px;
}

.settings-notices .notice {
  padding: 9px 12px;
}

.muted {
  color: var(--muted);
}

.plugin-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 16px;
}

.plugin-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px 12px;
  padding: 11px 12px;
  border: 1px solid var(--line);
  border-radius: 2px;
  background: var(--surface-2);
}

.plugin-row.missing {
  border-color: color-mix(in srgb, var(--warn) 22%, var(--line));
}

.plugin-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.plugin-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.plugin-id {
  font-size: 10.5px;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.plugin-tags {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  justify-content: flex-start;
}

.plugin-actions {
  grid-column: 2;
  grid-row: 1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.backup-note {
  margin-top: 12px;
  align-items: flex-start;
  word-break: break-all;
}

.backup-hint {
  margin: 10px 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--muted);
}

.plugin-badge {
  padding: 3px 8px;
  border-radius: 2px;
  font-size: 10.5px;
  white-space: nowrap;
  color: var(--muted);
  background: var(--surface-3);
}

.plugin-badge.ok {
  color: var(--ok);
  background: var(--ok-soft);
}

.plugin-badge.warn {
  color: var(--warn);
  background: var(--warn-soft);
}

.plugin-badge.info {
  color: var(--info);
  background: var(--info-soft);
}

.install-log {
  margin-top: 13px;
}

.behavior-list {
  display: flex;
  flex-direction: column;
}

.appearance-list {
  display: flex;
  flex-direction: column;
}

.appearance-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 11px 0;
  border-bottom: 1px solid var(--line);
}

.appearance-row:first-child {
  padding-top: 0;
}

.appearance-row:last-child {
  border-bottom: none;
}

.appearance-row p {
  margin: 3px 0 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--muted);
}

.appearance-row .n-switch {
  flex: 0 0 auto;
}

.appearance-foot {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  font-size: 10.5px;
  line-height: 1.6;
  color: var(--muted);
}

.appearance-foot kbd,
.appearance-foot code {
  padding: 0 3px;
  border: 1px solid var(--line);
  background: var(--surface-2);
  color: var(--ink-2);
  font-family: var(--font-mono);
  font-size: 9.5px;
}

.behavior-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}

.behavior-row:first-child {
  padding-top: 0;
}

.behavior-row:last-child {
  border-bottom: none;
}

.behavior-title {
  display: block;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
}

.behavior-row p {
  margin: 4px 0 0;
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--muted);
}

.behavior-row .n-switch {
  flex: 0 0 auto;
}

.behavior-test {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 9px;
  padding-top: 13px;
  border-top: 1px solid var(--line);
  font-size: 11px;
  color: var(--muted);
}

.form-stack {
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.form-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 11.5px;
  color: var(--muted);
}

.input-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.input-row .n-input {
  flex: 1;
  min-width: 0;
}

.form-stack > .n-button {
  align-self: flex-start;
  margin-top: 2px;
}

.snapshot-panel {
  padding: 0 !important;
}

.snapshot-panel details {
  padding: 16px 22px;
}

.snapshot-panel summary {
  display: flex;
  align-items: baseline;
  gap: 9px;
  cursor: pointer;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
  list-style: none;
  user-select: none;
}

.snapshot-panel summary::-webkit-details-marker {
  display: none;
}

.snapshot-panel summary::before {
  content: '+';
  width: 15px;
  color: var(--muted);
  font-weight: 500;
}

.snapshot-panel details[open] summary::before {
  content: '−';
}

.snapshot-panel summary small {
  font-size: 10.5px;
  font-weight: 400;
  color: var(--muted);
}

.snapshot-panel pre {
  margin-top: 12px;
}

@media (max-width: 900px) {
  .settings-layout {
    display: flex;
    flex-direction: column;
  }
  .settings-side {
    order: -1;
    width: 100%;
  }
  .settings-main {
    width: 100%;
  }
}

@media (max-width: 680px) {
  .kv-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 3px;
  }
  .plugin-row {
    grid-template-columns: minmax(0, 1fr);
  }
  .plugin-actions {
    grid-column: 1;
    grid-row: 2;
    justify-content: flex-start;
  }
  .plugin-tags {
    grid-row: 3;
  }
}
</style>
