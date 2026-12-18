import { computed, ref, watch } from 'vue'

const STORAGE_KEY = 'lesson-assistant-theme'
export type ThemeName = 'light' | 'dark'

function initialTheme(): ThemeName {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    /* 忽略本地存储不可用 */
  }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

const theme = ref<ThemeName>(initialTheme())
watch(
  theme,
  (value) => {
    document.documentElement.dataset.theme = value
    try {
      localStorage.setItem(STORAGE_KEY, value)
    } catch {
      /* 忽略本地存储不可用 */
    }
  },
  { immediate: true },
)

export function useTheme() {
  return {
    theme,
    isDark: computed(() => theme.value === 'dark'),
    toggleTheme: () => {
      theme.value = theme.value === 'dark' ? 'light' : 'dark'
    },
  }
}
