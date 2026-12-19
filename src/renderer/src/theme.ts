import type { GlobalThemeOverrides } from 'naive-ui'

const FALLBACK = {
  dark: {
    brand: '#63e3a6',
    brandStrong: '#9af4c8',
    info: '#84b9df',
    ok: '#63e3a6',
    warn: '#e9bc64',
    err: '#f07a7a',
    bg: '#070b0c',
    surface: '#0d1314',
    surface2: '#111a1b',
    ink: '#e4ede7',
    ink2: '#b1c0b8',
    muted: '#7f9088',
    line: 'rgba(186, 225, 205, 0.12)',
  },
  light: {
    brand: '#0b7a57',
    brandStrong: '#075f43',
    info: '#34678f',
    ok: '#117a55',
    warn: '#93600b',
    err: '#a83f3f',
    bg: '#eef0e8',
    surface: '#f8f9f4',
    surface2: '#f0f2ea',
    ink: '#141b17',
    ink2: '#3a463f',
    muted: '#69776f',
    line: 'rgba(20, 40, 28, 0.13)',
  },
} as const

function readVar(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

function soft(color: string, amount: number): string {
  return `color-mix(in srgb, ${color} ${amount}%, white)`
}

/**
 * Naive UI 与项目共用同一份 CSS 变量，避免主题色在 styles.css 和 theme.ts 里各写一套。
 * 调用方需在 appearance.theme 变化时重新计算，让函数读取最新的 CSS 变量。
 */
export function buildThemeOverrides(dark: boolean): GlobalThemeOverrides {
  const fallback = dark ? FALLBACK.dark : FALLBACK.light
  const v = (name: string, key: keyof typeof fallback): string => readVar(name, fallback[key])

  const brand = v('--brand', 'brand')
  const brandStrong = v('--brand-strong', 'brandStrong')
  const info = v('--info', 'info')
  const ok = v('--ok', 'ok')
  const warn = v('--warn', 'warn')
  const err = v('--err', 'err')
  const bg = v('--bg', 'bg')
  const surface = v('--surface', 'surface')
  const surface2 = v('--surface-2', 'surface2')
  const ink = v('--ink', 'ink')
  const ink2 = v('--ink-2', 'ink2')
  const muted = v('--muted', 'muted')
  const line = v('--line', 'line')
  const fontFamily = readVar('--font-ui', '"Noto Sans SC", "Microsoft YaHei UI", system-ui, sans-serif')
  const fontFamilyMono = readVar('--font-mono', '"Cascadia Code", Consolas, monospace')

  return {
    common: {
      primaryColor: brand,
      primaryColorHover: brandStrong,
      primaryColorPressed: soft(brand, 80),
      primaryColorSuppl: brand,
      infoColor: info,
      infoColorHover: soft(info, 82),
      infoColorPressed: soft(info, 75),
      infoColorSuppl: info,
      successColor: ok,
      successColorHover: soft(ok, 82),
      successColorPressed: soft(ok, 75),
      successColorSuppl: ok,
      warningColor: warn,
      warningColorHover: soft(warn, 82),
      warningColorPressed: soft(warn, 75),
      warningColorSuppl: warn,
      errorColor: err,
      errorColorHover: soft(err, 82),
      errorColorPressed: soft(err, 75),
      errorColorSuppl: err,
      bodyColor: bg,
      cardColor: surface,
      modalColor: surface,
      popoverColor: surface,
      tableColor: surface,
      inputColor: surface2,
      actionColor: surface2,
      hoverColor: `color-mix(in srgb, ${ink} 7%, transparent)`,
      pressedColor: `color-mix(in srgb, ${ink} 12%, transparent)`,
      borderColor: line,
      dividerColor: line,
      textColorBase: ink,
      textColor1: ink,
      textColor2: ink2,
      textColor3: muted,
      placeholderColor: v('--faint', 'muted'),
      iconColor: ink2,
      borderRadius: '2px',
      borderRadiusSmall: '2px',
      fontFamily,
      fontFamilyMono,
      boxShadow1: 'none',
      boxShadow2: '0 16px 40px rgba(0, 0, 0, 0.42)',
      boxShadow3: '0 24px 64px rgba(0, 0, 0, 0.52)',
    },
    Button: {
      borderRadiusTiny: '2px',
      borderRadiusSmall: '2px',
      borderRadiusMedium: '2px',
      borderRadiusLarge: '2px',
      fontWeight: '600',
      fontWeightStrong: '700',
    },
    Input: { borderRadius: '2px', color: surface2, colorFocus: surface2 },
    Slider: {
      railColor: line,
      railColorHover: `color-mix(in srgb, ${ink} 22%, transparent)`,
      fillColor: brand,
      fillColorHover: brandStrong,
      railHeight: '4px',
      handleSize: '16px',
      handleColor: surface,
      handleBoxShadow: `0 0 0 2px ${brand}`,
      handleBoxShadowHover: `0 0 0 2px ${brandStrong}`,
      handleBoxShadowActive: `0 0 0 2px ${brandStrong}`,
      handleBoxShadowFocus: `0 0 0 2px ${brandStrong}`,
    },
    Progress: { railColor: line, fillColor: brand },
  }
}
