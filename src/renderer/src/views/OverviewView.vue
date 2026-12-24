<script setup lang="ts">
import { computed } from 'vue'
import { useAppStore } from '@/stores/app'
import type { NoteSummary } from '@/types'
import { formatDateTime, formatRelative } from '@/utils/format'
import { engineStateInfo, noteStatusInfo } from '@/utils/status'
import SetupGuide from '@/components/SetupGuide.vue'

const store = useAppStore()

const sortedNotes = computed(() =>
  [...store.notes].sort(
    (a, b) =>
      (b.updatedAt ?? 0) - (a.updatedAt ?? 0) ||
      (b.order ?? 0) - (a.order ?? 0) ||
      a.title.localeCompare(b.title),
  ),
)
const latest = computed<NoteSummary | null>(() => sortedNotes.value[0] ?? null)
const recentOthers = computed(() => sortedNotes.value.slice(1, 3))
const resume = computed(() => store.studyItems.find(item => item.id === store.studySelectedId)
  ?? store.studyItems.find(item => item.quizCount)
  ?? store.studyItems[0])
const subjects = computed(() => store.subjects)
const ledger = computed(() => store.snapshot?.notes.ledger)
const pipelineStages = computed(() => store.snapshot?.pipeline?.stages ?? [])
const pipelineTitle = computed(() => store.snapshot?.pipeline?.title ?? '')
const course = computed(() => {
  const snap = store.snapshot
  if (snap?.pipeline.noteId) return '笔记已保存'
  if (snap?.pipeline.ambiguous) return '需要处理 · 有多篇同名笔记，请从列表选择'
  if (!snap?.engine.fresh) return '需要处理 · 等待引擎连接'
  if (!snap.control.enabled) return '自动检测已关闭'
  if (!pipelineTitle.value) return '等待打开课程'
  const classification = pipelineStages.value.find(stage => stage.key === 'classify')
  if (classification?.detail.includes('非课程')) return '未生成 · 识别为非课程'
  return classification?.done ? '正在整理' : '已检测到视频'
})
const activeStage = computed(() => pipelineStages.value.findIndex((stage) => !stage.done))
const foreground = computed(() => store.snapshot?.foreground ?? null)
const stateInfo = computed(() => engineStateInfo(store.state))
const pendingCount = computed(() => store.notes.filter((note) => note.queued || note.status === 'pending').length)

const dshReady = computed(() => {
  const env = store.snapshot?.dsh
  if (!env) return true
  return Boolean(env.cli) && env.profileExists && !env.pdfWorkerMissing &&
    store.snapshot?.setup?.phase !== 'failed' &&
    env.plugins.every((p) => p.installed && p.configured && !p.installedMissing.length && !p.temporaryLink)
})

const latestStatus = computed(() => (latest.value ? noteStatusInfo(latest.value) : null))
const pollSeconds = computed(() => Math.round((store.control?.pollIntervalMs ?? 15000) / 1000))

function openNote(id: string) {
  void store.selectNote(id).catch(e => store.lastError = String(e))
}

function openSubject(subject = '') {
  store.openNotes(subject)
}

function pipelineDetail(detail: string): string {
  return detail.length > 64 ? detail.slice(0, 64) + '…' : detail
}
</script>

<template>
  <div class="home">
    <SetupGuide v-if="!dshReady" />

    <div v-if="store.snapshot && !store.snapshot.engine.fresh" class="notice warn">
      <span>未收到近期引擎心跳。自动记录、批量导入和资料整理等待引擎，本地笔记和已有练习可用。</span>
      <button class="text-button" @click="store.activeTab = 'settings'">检查 DSH</button>
    </div>
    <section class="hero-grid">
      <article class="panel now-card">
        <div class="now-top">
          <span class="kicker"><span class="live-mark" :class="`tone-${stateInfo.tone}`"></span>当前屏幕</span>
          <span class="status-badge" :class="`tone-${stateInfo.tone}`">{{ stateInfo.label }}</span>
        </div>

        <template v-if="foreground?.title">
          <h2 class="now-title">{{ foreground.title }}</h2>
          <p class="now-meta">
            {{ foreground.proc || '未知进程' }} · 采样于 {{ formatDateTime(foreground.at) }}
          </p>
        </template>
        <template v-else>
          <h2 class="now-title now-title--quiet">还没有捕捉到课程画面</h2>
          <p class="now-meta">切到 B 站课程视频页，助手会自己认出它，然后把这一节课整理成笔记。</p>
        </template>

        <div class="now-pipeline">
          <div class="pipeline-head">
            <span class="pipeline-title">{{ course }}</span>
            <span v-if="pipelineStages.length" class="pipeline-progress">
              {{ pipelineStages.filter((stage) => stage.done).length }}/{{ pipelineStages.length }} 步完成
            </span>
          </div>
          <p v-if="pipelineTitle" class="now-meta">最近课程 · {{ pipelineTitle }}</p>
          <button v-if="store.snapshot?.pipeline.noteId" class="text-button" @click="openNote(store.snapshot.pipeline.noteId)">查看本节笔记</button>
          <ol v-if="pipelineStages.length" class="pipeline-steps">
            <li
              v-for="(stage, index) in pipelineStages"
              :key="stage.key"
              class="pipeline-step"
              :class="{ done: stage.done, current: index === activeStage }"
              :title="stage.detail"
            >
              <span class="step-dot">
                <svg v-if="stage.done" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7" />
                </svg>
                <template v-else>{{ index + 1 }}</template>
              </span>
              <span class="step-body">
                <span class="step-label">{{ stage.label }}</span>
                <span class="step-detail">{{ pipelineDetail(stage.detail) || '等待中' }}</span>
              </span>
            </li>
          </ol>
          <p v-else class="quiet">暂无课程记录。</p>
        </div>

        <div class="now-foot">
          <span>刷新于 {{ formatRelative(store.snapshot?.at) }}</span>
          <span>检测间隔 {{ pollSeconds }} 秒</span>
          <button class="text-button" @click="openSubject('')">打开笔记</button>
        </div>
      </article>

      <aside class="side-stack">
        <article class="panel latest-card">
          <div class="panel-head compact">
            <h3>最新笔记</h3>
            <button class="icon-link" aria-label="查看全部笔记" title="查看全部笔记" @click="openSubject('')">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M5 12h14" /><path d="M13 6l6 6-6 6" />
              </svg>
            </button>
          </div>
          <template v-if="latest">
            <div class="latest-tags">
              <span class="subject-tag">{{ latest.subject }}</span>
              <span v-if="latestStatus" class="status-badge" :class="`tone-${latestStatus.tone}`">{{ latestStatus.label }}</span>
            </div>
            <button class="latest-title" @click="openNote(latest.id)">{{ latest.title }}</button>
            <p class="latest-meta">{{ latest.chars }} 字 · {{ formatRelative(latest.updatedAt) }}</p>
            <div v-if="recentOthers.length" class="recent-list">
              <button v-for="note in recentOthers" :key="note.id" class="recent-row" @click="openNote(note.id)">
                <span class="recent-dot"></span>
                <span class="recent-body">
                  <span class="recent-title">{{ note.title }}</span>
                  <span class="recent-meta">{{ note.subject }} · {{ formatRelative(note.updatedAt) }}</span>
                </span>
              </button>
            </div>
          </template>
          <div v-else class="empty-inline compact">
            <p>第一节课整理完，这里就会出现最新的笔记。</p>
          </div>
        </article>

        <article class="panel ledger-card">
          <div class="panel-head compact">
            <h3>继续复习</h3>
            <button class="text-button" @click="store.openStudy()">全部资料</button>
          </div>
          <button v-if="resume" class="latest-title" @click="store.openStudy(resume.id)">{{ resume.title }}</button>
          <button v-else class="text-button" @click="store.openStudy()">导入资料</button>
          <details class="diagnostics">
            <summary>学习统计与诊断</summary>
          <dl class="stat-grid">
            <div>
              <dt>学科</dt>
              <dd>{{ subjects.length }}</dd>
            </div>
            <div>
              <dt>笔记</dt>
              <dd>{{ store.notes.length }}</dd>
            </div>
            <div>
              <dt>已投递</dt>
              <dd>{{ ledger?.counts.delivered ?? 0 }}</dd>
            </div>
            <div>
              <dt>待投递</dt>
              <dd>{{ pendingCount }}</dd>
            </div>
          </dl>
          <p class="ledger-foot">
            台账 {{ ledger?.total ?? 0 }} 条 · 基线 {{ ledger?.counts.baseline ?? 0 }} · 失败
            {{ ledger?.counts.failed ?? 0 }} · 放弃 {{ ledger?.counts.gaveup ?? 0 }}
            {{ ledger?.primed ? ' · 已初始化' : ' · 未初始化' }}
          </p>
          <p class="ledger-foot">引擎心跳 · {{ store.snapshot?.engine.fresh ? '正常' : '未连接' }}</p>
          <button class="text-button" @click="store.activeTab = 'logs'">查看日志</button>
          </details>
        </article>
      </aside>
    </section>

    <section class="panel shelf-panel">
      <div class="panel-head">
        <div>
          <h3>学科书架</h3>
          <p>每个学科都是一本还在生长的册子。</p>
        </div>
        <span class="shelf-count">{{ subjects.length }} 本</span>
      </div>
      <div v-if="subjects.length" class="shelf-list">
        <button v-for="(subject, index) in subjects" :key="subject.subject" class="shelf-row" @click="openSubject(subject.subject)">
          <span class="spine" :class="`spine-${index % 4}`"></span>
          <span class="shelf-main">
            <span class="shelf-subject">{{ subject.subject }}</span>
            <span class="shelf-meta">{{ subject.videos }} 个视频 · {{ subject.notes }} 篇笔记</span>
          </span>
          <span class="shelf-docx" :class="{ ready: subject.docx.exists }">{{ subject.docx.exists ? 'Word 就绪' : 'Word 待生成' }}</span>
          <span class="shelf-time">{{ subject.docx.updatedAt ? formatRelative(subject.docx.updatedAt) : '—' }}</span>
          <span class="shelf-arrow" aria-hidden="true">→</span>
        </button>
      </div>
      <div v-else class="empty-inline">
        <span class="empty-icon" aria-hidden="true">⌘</span>
        <p>书架还空着。认真看完一节课，或者去批量导入一个合集。</p>
        <button class="text-button" @click="store.activeTab = 'import'">去批量导入 →</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.home {
  display: flex;
  flex-direction: column;
  gap: var(--stack-gap);
}

.hero-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.62fr) minmax(300px, 0.88fr);
  gap: var(--stack-gap);
  align-items: stretch;
}

.now-card {
  display: flex;
  flex-direction: column;
  padding: var(--panel-pad);
  background:
    radial-gradient(120% 90% at 100% 0%, color-mix(in srgb, var(--brand) 8%, transparent), transparent 55%),
    linear-gradient(0deg, color-mix(in srgb, var(--grid-line) 70%, transparent) 1px, transparent 1px),
    var(--surface);
  background-size: auto, 100% 12px, auto;
}

.now-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.live-mark {
  width: 7px;
  height: 7px;
  border-radius: 0;
  background: var(--muted);
  display: inline-block;
}

.live-mark.tone-ok {
  background: var(--brand);
}

.live-mark.tone-warn {
  background: var(--warn);
}

.live-mark.tone-err {
  background: var(--err);
}

.live-mark.tone-info {
  background: var(--info);
}

.now-title {
  margin: 14px 0 0;
  font: 600 25px/1.3 var(--font-display);
  letter-spacing: 0.005em;
  color: var(--ink);
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.now-title--quiet {
  color: var(--ink-2);
}

.now-meta {
  margin: 10px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--muted);
}

.now-pipeline {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}

.pipeline-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 11px;
}

.pipeline-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-2);
}

.pipeline-progress {
  font-size: 11px;
  color: var(--muted);
}

.now-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-top: auto;
  padding-top: 14px;
  font-size: 11.5px;
  color: var(--muted);
}

.now-foot .text-button {
  margin-left: auto;
}

.side-stack {
  display: flex;
  flex-direction: column;
  gap: var(--stack-gap);
  min-width: 0;
}

.latest-card {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: var(--panel-pad);
}

.icon-link {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 2px;
  background: transparent;
  color: var(--muted);
  transition: color 160ms ease, border-color 160ms ease, background 160ms ease;
}

.icon-link:hover {
  color: var(--brand);
  border-color: color-mix(in srgb, var(--brand) 35%, var(--line));
  background: var(--brand-soft);
}

.latest-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
}

.latest-title {
  margin: 11px 0 0;
  padding: 0;
  border: none;
  background: transparent;
  text-align: left;
  font: 600 17px/1.45 var(--font-display);
  color: var(--ink);
  overflow-wrap: anywhere;
}

.latest-title:hover {
  color: var(--brand-strong);
}

.latest-meta {
  margin: 7px 0 0;
  font-size: 11.5px;
  color: var(--muted);
}

.recent-list {
  margin-top: 15px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.recent-row {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 7px 6px;
  margin: 0 -6px;
  border: none;
  border-radius: 2px;
  background: transparent;
  text-align: left;
  transition: background 160ms ease;
}

.recent-row:hover {
  background: var(--surface-2);
}

.recent-dot {
  width: 5px;
  height: 5px;
  border-radius: 0;
  background: var(--faint);
  margin-top: 6px;
  flex: 0 0 auto;
}

.recent-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.recent-title {
  font-size: 12px;
  color: var(--ink-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.recent-meta {
  font-size: 10.5px;
  color: var(--muted);
}

.ledger-card {
  padding: var(--panel-pad);
}

.diagnostics { margin-top: 14px; border-top: 1px solid var(--line); }
.diagnostics summary { padding: 12px 0; cursor: pointer; color: var(--muted); }

.stat-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 18px;
  margin: 0;
}

.stat-grid div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 9px;
  border-bottom: 1px solid var(--line);
}

.stat-grid dt {
  font-size: 11.5px;
  color: var(--muted);
}

.stat-grid dd {
  margin: 0;
  font: 600 21px/1 var(--font-display);
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.ledger-foot {
  margin: 12px 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--muted);
}

.shelf-panel {
  padding: var(--panel-pad) var(--panel-pad) 8px;
}

.shelf-count {
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
}

.shelf-list {
  display: flex;
  flex-direction: column;
}

.shelf-row {
  display: flex;
  align-items: center;
  gap: 15px;
  width: 100%;
  padding: 14px 8px;
  border: none;
  border-top: 1px solid var(--line);
  background: transparent;
  text-align: left;
  transition: background 160ms ease, padding 160ms ease;
}

.shelf-row:hover {
  background: var(--surface-2);
  border-radius: 2px;
}

.spine {
  width: 5px;
  height: 38px;
  flex: 0 0 auto;
  border-radius: 1px;
  background: linear-gradient(180deg, var(--brand), color-mix(in srgb, var(--brand) 55%, #000));
}

.spine-1 {
  background: linear-gradient(180deg, var(--accent), color-mix(in srgb, var(--accent) 55%, #000));
}

.spine-2 {
  background: linear-gradient(180deg, var(--info), color-mix(in srgb, var(--info) 55%, #000));
}

.spine-3 {
  background: linear-gradient(180deg, var(--warn), color-mix(in srgb, var(--warn) 55%, #000));
}

.shelf-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}

.shelf-subject {
  font: 600 16px/1.3 var(--font-display);
  color: var(--ink);
  overflow-wrap: anywhere;
}

.shelf-meta {
  font-size: 11.5px;
  color: var(--muted);
}

.shelf-docx {
  padding: 3px 8px;
  border-radius: 2px;
  border: 1px solid var(--line);
  font-size: 10.5px;
  color: var(--muted);
  background: var(--surface-3);
  white-space: nowrap;
}

.shelf-docx.ready {
  color: var(--ok);
  background: var(--ok-soft);
  border-color: color-mix(in srgb, var(--ok) 30%, transparent);
}

.shelf-time {
  width: 92px;
  text-align: right;
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
}

.shelf-arrow {
  color: var(--faint);
  font-size: 16px;
  transition: transform 160ms ease, color 160ms ease;
}

.shelf-row:hover .shelf-arrow {
  color: var(--brand);
  transform: translateX(3px);
}

.empty-icon {
  font-size: 26px;
  color: var(--faint);
}

@media (max-width: 1120px) {
  .hero-grid {
    grid-template-columns: minmax(0, 1.3fr) minmax(270px, 0.9fr);
  }
  .now-title {
    font-size: 22px;
  }
  .now-card {
    padding: 14px;
  }
  .stat-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
}

@media (max-width: 880px) {
  .hero-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .now-title {
    font-size: 20px;
  }
  .shelf-time {
    display: none;
  }
}
</style>
