import { computed, ref, watch } from 'vue'
import { defaultAppearance, type AppAppearance, type ThemeMode } from '@shared/settings'

const LEGACY_STORAGE_KEY = 'lesson-assistant-theme'

export type ThemeName = ThemeMode

const appearance = ref<AppAppearance>(defaultAppearance())

function applyAppearanceDom(value: AppAppearance): void {
  const root = document.documentElement
  root.dataset.theme = value.theme
  root.dataset.density = value.density
  root.dataset.effects = value.terminalEffects ? 'on' : 'off'
}

watch(appearance, applyAppearanceDom, { deep: true, immediate: true, flush: 'sync' })

/** 用已保存的设置替换当前外观状态，并立即同步到 DOM。 */
export function setAppearance(next: AppAppearance): void {
  appearance.value = { ...next }
}

/** 只改动部分外观字段；持久化由 store 调用 saveAppearance 完成。 */
export function patchAppearance(patch: Partial<AppAppearance>): void {
  appearance.value = { ...appearance.value, ...patch }
}

/** 取出旧版本写在 localStorage 里的主题偏好，并清掉这个旧键。 */
export function consumeLegacyTheme(): ThemeMode | null {
  try {
    const saved = localStorage.getItem(LEGACY_STORAGE_KEY)
    if (saved !== 'light' && saved !== 'dark') return null
    localStorage.removeItem(LEGACY_STORAGE_KEY)
    return saved
  } catch {
    return null
  }
}

export function useTheme() {
  return {
    appearance,
    theme: computed(() => appearance.value.theme),
    isDark: computed(() => appearance.value.theme === 'dark'),
    toggleTheme: () => {
      patchAppearance({ theme: appearance.value.theme === 'dark' ? 'light' : 'dark' })
    },
  }
}
