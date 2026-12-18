import type { App, Component } from 'vue'
import {
  NButton,
  NCheckbox,
  NCheckboxGroup,
  NConfigProvider,
  NDialogProvider,
  NInput,
  NInputNumber,
  NMessageProvider,
  NProgress,
  NSelect,
  NSlider,
  NSpin,
  NSwitch,
} from 'naive-ui'

/** 按需引入：只注册当前界面实际用到的 naive-ui 组件，并在主题里统一覆盖变量。 */
const components: Array<[string, Component]> = [
  ['NButton', NButton],
  ['NCheckbox', NCheckbox],
  ['NCheckboxGroup', NCheckboxGroup],
  ['NConfigProvider', NConfigProvider],
  ['NDialogProvider', NDialogProvider],
  ['NInput', NInput],
  ['NInputNumber', NInputNumber],
  ['NMessageProvider', NMessageProvider],
  ['NProgress', NProgress],
  ['NSelect', NSelect],
  ['NSlider', NSlider],
  ['NSpin', NSpin],
  ['NSwitch', NSwitch],
]

export function setupNaive(app: App) {
  for (const [name, comp] of components) app.component(name, comp)
}
