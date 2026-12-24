<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAppStore } from '@/stores/app'
import { getNote } from '@/api'
import { mdToHtml } from '@/utils/md'
import { noteStatusInfo } from '@/utils/status'
import AppIcon from '@/components/AppIcon.vue'

const store = useAppStore()

const latest = computed(() => {
  const list = [...store.notes].sort(
    (a, b) =>
      (b.updatedAt ?? 0) - (a.updatedAt ?? 0) ||
      (b.order ?? 0) - (a.order ?? 0) ||
      a.title.localeCompare(b.title),
  )
  return list[0] ?? null
})

const previewHtml = ref('')
const loading = ref(false)
const previewedKey = ref('')

watch(
  () => (latest.value ? `${latest.value.id}:${latest.value.hash}:${latest.value.updatedAt}` : ''),
  async (key) => {
    const note = latest.value
    if (!note || key === previewedKey.value) return
    previewedKey.value = key
    loading.value = true
    try {
      const result = await getNote(note.id)
      previewHtml.value = mdToHtml(result.note.body)
    } catch {
      previewHtml.value = '<p>读取笔记失败</p>'
    } finally {
      loading.value = false
    }
  },
  { immediate: true },
)

const stages = computed(() => store.snapshot?.pipeline?.stages ?? [])
const pipelineTitle = computed(() => store.snapshot?.pipeline?.title ?? '')
const doneCount = computed(() => stages.value.filter((stage) => stage.done).length)
const activeStage = computed(() => stages.value.findIndex((stage) => !stage.done))
const latestStatus = computed(() => (latest.value ? noteStatusInfo(latest.value) : null))

function openLatest() {
  if (!latest.value) return
  void store.selectNote(latest.value.id).catch(e => store.lastError = String(e))
}
</script>

<template>
  <div class="summary-page">
    <section class="panel process-panel">
      <div class="panel-head">
        <div>
          <span class="kicker">正在整理的一节课</span>
          <h3 class="process-title">{{ pipelineTitle || '等待一节课出现…' }}</h3>
          <p v-if="!pipelineTitle">当引擎运行、前台是 B 站视频页时，五个步骤会依次亮起来。</p>
        </div>
        <span v-if="stages.length" class="process-count">{{ doneCount }}/{{ stages.length }} 步</span>
      </div>

      <ol v-if="stages.length" class="summary-steps">
        <li
          v-for="(stage, index) in stages"
          :key="stage.key"
          class="summary-step"
          :class="{ done: stage.done, current: index === activeStage }"
        >
          <span class="summary-num">
            <AppIcon v-if="stage.done" name="check" :size="14" />
            <template v-else>{{ index + 1 }}</template>
          </span>
          <span class="summary-step-label">{{ stage.label }}</span>
          <span class="summary-step-detail">{{ stage.detail || '等待中' }}</span>
        </li>
      </ol>
      <div v-else class="empty-inline compact">
        <p>还没有正在处理的视频。看完一节，或者去批量导入一个合集。</p>
      </div>
    </section>

    <section class="panel preview-panel">
      <div class="panel-head">
        <div>
          <h3>最新笔记预览</h3>
          <p v-if="latest">{{ latest.subject }} · {{ latest.title }}</p>
        </div>
        <div v-if="latest" class="panel-actions">
          <span v-if="latestStatus" class="status-badge" :class="`tone-${latestStatus.tone}`">{{ latestStatus.label }}</span>
          <span class="preview-meta">{{ latest.chars }} 字</span>
          <n-button size="small" type="primary" @click="openLatest">在笔记里打开</n-button>
        </div>
      </div>
      <n-spin :show="loading">
        <article class="paper-preview">
          <div v-if="previewHtml" class="md-preview" v-html="previewHtml"></div>
          <div v-else class="empty-inline">
            <p>还没有可以预览的笔记。等第一节课整理完，这里会铺开一篇完整的笔记。</p>
          </div>
        </article>
      </n-spin>
    </section>
  </div>
</template>

<style scoped>
.summary-page {
  display: flex;
  flex-direction: column;
  gap: var(--stack-gap);
}

.process-panel {
  padding: var(--panel-pad);
}

.process-title {
  margin-top: 6px !important;
  font-size: 19px !important;
  line-height: 1.45 !important;
  overflow-wrap: anywhere;
}

.process-count {
  padding: 3px 9px;
  border-radius: 2px;
  border: 1px solid color-mix(in srgb, var(--brand) 26%, transparent);
  background: var(--brand-soft);
  color: var(--brand-strong);
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.04em;
  white-space: nowrap;
}

.summary-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}

.summary-step {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 10px 11px;
  border-radius: 2px;
  border: 1px solid var(--line);
  background: var(--surface-2);
  min-width: 0;
}

.summary-step.done {
  border-color: color-mix(in srgb, var(--brand) 26%, transparent);
  background: var(--brand-soft);
}

.summary-step.current {
  border-color: var(--accent);
  background: var(--accent-soft);
  box-shadow: inset 2px 0 0 var(--accent);
}

.summary-num {
  width: 22px;
  height: 22px;
  border-radius: 1px;
  display: grid;
  place-items: center;
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 700;
  color: var(--muted);
  background: var(--surface-3);
}

.summary-step.done .summary-num {
  color: var(--on-brand);
  background: var(--brand);
}

.summary-step.current .summary-num {
  color: #1a1104;
  background: var(--accent);
}

.summary-step-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}

.summary-step-detail {
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.preview-panel {
  padding: var(--panel-pad);
}

.preview-meta {
  font-size: 11.5px;
  color: var(--muted);
}

.paper-preview {
  min-height: 220px;
  padding: 12px 24px 24px;
  border-radius: 2px;
  border: 1px solid var(--line);
  background: var(--bg);
  max-height: calc(100vh - 420px);
  overflow-y: auto;
}

.paper-preview .md-preview {
  max-width: 720px;
  margin: 0 auto;
}

@media (max-width: 1000px) {
  .summary-steps {
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  }
  .paper-preview {
    max-height: none;
  }
}
</style>
