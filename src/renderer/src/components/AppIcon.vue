<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ name: string; size?: number }>()

const icons: Record<string, string[]> = {
  home: ['M3 10.5 12 3l9 7.5', 'M5 9.5V21h14V9.5', 'M9.5 21v-6h5v6'],
  radio: ['M3 12h3.5l2.5-6 4 12 2.5-6H21'],
  sparkles: [
    'M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6z',
    'M19 14l.8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8z',
    'M5 15l.6 1.7L7.3 17l-1.7.6L5 19.3l-.6-1.7L2.7 17l1.7-.3z',
  ],
  note: ['M6 3h9l4 4v14H6z', 'M14 3v5h5', 'M9 12h7', 'M9 16h5'],
  import: ['M12 3v12', 'M7 10l5 5 5-5', 'M4 20h16'],
  settings: [
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
    'M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  ],
  terminal: ['M4 5h16v14H4z', 'M8 9l3 3-3 3', 'M13 15h4'],
  sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8', 'M12 2v2', 'M12 20v2', 'M2 12h2', 'M20 12h2', 'M4.9 4.9l1.4 1.4', 'M17.7 17.7l1.4 1.4', 'M19.1 4.9l-1.4 1.4', 'M6.3 17.7l-1.4 1.4'],
  moon: ['M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5z'],
  search: ['M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13', 'M15.5 15.5 21 21'],
  play: ['M8 5v14l11-7z'],
  arrowRight: ['M5 12h14', 'M13 6l6 6-6 6'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  x: ['M6 6l12 12', 'M18 6 6 18'],
  refresh: ['M20 11a8 8 0 0 0-14.5-3L4 9', 'M4 4v5h5', 'M4 13a8 8 0 0 0 14.5 3L20 15', 'M20 20v-5h-5'],
  copy: ['M9 9h10v11H9z', 'M5 15H4V4h11v1'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v6', 'M14 11v6'],
  send: ['M21 3 10 14', 'M21 3l-7 18-4-7-7-4z'],
  book: ['M4 5.5C6.5 4.5 9.5 4.5 12 6c2.5-1.5 5.5-1.5 8-.5V19c-2.5-1-5.5-1-8 .5-2.5-1.5-5.5-1.5-8-.5z', 'M12 6v13.5'],
  folder: ['M3 6h6l2 2h10v11H3z'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M10 5H5v14h14v-5'],
  alert: ['M12 3 2.5 20h19z', 'M12 9v5', 'M12 17h.01'],
  clock: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16', 'M12 8v4l2.5 1.5'],
  study: ['M5 4.5h6v15H5z', 'M13 4.5h6v15h-6z', 'M8 9h1', 'M15 9h1.5', 'M15 12.5h2'],
  upload: ['M12 15V3', 'M7 8l5-5 5 5', 'M4 15v5h16v-5'],
  image: ['M4 5h16v14H4z', 'M8.5 9.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3', 'M4 16l5-5 4 4 2-2 5 5'],
  target: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8', 'M12 12h.01'],
  chevronDown: ['M6 9l6 6 6-6'],
  chevronLeft: ['M15 6l-6 6 6 6'],
  chevronRight: ['M9 6l6 6-6 6'],
  panelLeft: ['M4 4h16v16H4z', 'M9 4v16'],
  bolt: ['M13 2 4 14h7l-1 8 9-12h-7z'],
  shield: ['M12 3l7 3v6c0 4-3 6.5-7 9-4-2.5-7-5-7-9V6z', 'M9 12l2 2 4-4'],
  info: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16', 'M12 11v5', 'M12 8h.01'],
  file: ['M6 3h8l4 4v14H6z', 'M14 3v5h5'],
  layers: ['M12 3 3 8l9 5 9-5z', 'M3 12l9 5 9-5', 'M3 16l9 5 9-5'],
}

const paths = computed(() => icons[props.name] ?? icons.note)
</script>

<template>
  <svg
    :width="size ?? 18"
    :height="size ?? 18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path v-for="(d, index) in paths" :key="index" :d="d" />
  </svg>
</template>
