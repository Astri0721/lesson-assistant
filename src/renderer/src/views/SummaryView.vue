<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAppStore } from '@/stores/app'
import { getNote } from '@/api'
import { mdToHtml } from '@/utils/md'

const props = defineProps<{ onOpenNotes?: () => void }>()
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
const previewedId = ref('')

watch(
  latest,
  async (note) => {
    if (!note || previewedId.value === note.id) return
    previewedId.value = note.id
    loading.value = true
    try {
      const result = await getNote(note.id)
      previewHtml.value = mdToHtml(result.note.body)
    } catch {
      previewHtml.value = '读取笔记失败'
    } finally {
      loading.value = false
    }
  },
  { immediate: true },
)

const stages = computed(() => store.snapshot?.pipeline?.stages ?? [])
const pipelineTitle = computed(() => store.snapshot?.pipeline?.title ?? '')
</script>

<template>
  <n-space vertical :size="16" style="padding: 18px 0">
    <n-card title="实时总结" size="small">
      <n-text depth="3" style="font-size: 13px">
        {{ pipelineTitle ? '当前视频：' + pipelineTitle : '等待检测…（引擎运行且前台是 B 站视频页时开始）' }}
      </n-text>
      <n-grid :cols="5" :x-gap="10" style="margin-top: 12px" responsive="screen">
        <n-gi v-for="stage in stages" :key="stage.key" span="1 m:2 s:5">
          <n-card size="small" :bordered="true" :style="stage.done ? 'border-color:#18a058' : ''">
            <n-space vertical :size="4">
              <n-text depth="3" style="font-size: 12px">{{ stage.done ? '✅ ' : '⬜ ' }}{{ stage.label }}</n-text>
              <n-text style="font-size: 13px">{{ stage.detail || '—' }}</n-text>
            </n-space>
          </n-card>
        </n-gi>
      </n-grid>
    </n-card>

    <n-card title="最新笔记预览" size="small">
      <template #header-extra>
        <n-space :size="8" align="center">
          <n-text v-if="latest" depth="3" style="font-size: 12px">
            {{ latest.subject }} · {{ latest.title }} · {{ latest.chars }} 字 · 状态 {{ latest.status }}
          </n-text>
          <n-button v-if="latest" size="small" type="primary" @click="props.onOpenNotes?.()">在「笔记管理」中打开</n-button>
        </n-space>
      </template>
      <n-spin :show="loading">
        <div v-if="previewHtml" class="md-preview" v-html="previewHtml" />
        <n-empty v-else description="暂无笔记" style="padding: 20px 0" />
      </n-spin>
    </n-card>
  </n-space>
</template>
