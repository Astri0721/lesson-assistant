export interface NavItem {
  key: string
  label: string
  icon: string
  code: string
  description: string
}

export interface NavGroup {
  label: string
  items: NavItem[]
}

export const navGroups: NavGroup[] = [
  {
    label: '今天',
    items: [
      { key: 'overview', label: '首页', icon: 'home', code: 'TODAY/00', description: '今天屏幕里在学什么，一眼看完。' },
      { key: 'poll', label: '实时轮询', icon: 'radio', code: 'TODAY/01', description: '看看助手是怎么识别当前窗口和课程画面的。' },
      { key: 'summary', label: '实时总结', icon: 'sparkles', code: 'TODAY/02', description: '一节课从被捕捉，到变成笔记的全过程。' },
    ],
  },
  {
    label: '资料',
    items: [
      { key: 'notes', label: '笔记管理', icon: 'note', code: 'DATA/01', description: '查找、打磨和投递你的学习笔记。' },
      { key: 'import', label: '批量导入', icon: 'import', code: 'DATA/02', description: '把一个合集补成一套完整的课程笔记。' },
      { key: 'study', label: '复习资料', icon: 'study', code: 'DATA/03', description: '把老师给的讲义、PPT、PDF 和图片，整理成带重点的复习笔记。' },
    ],
  },
  {
    label: '系统',
    items: [
      { key: 'settings', label: '设置', icon: 'settings', code: 'SYS/01', description: '环境、路径、外观和引擎行为。' },
      { key: 'logs', label: '日志', icon: 'terminal', code: 'SYS/02', description: '后台刚刚做了什么，都在这里。' },
    ],
  },
]

export const allTabs = navGroups.flatMap((group) => group.items)

export const pageMeta: Record<string, { title: string; description: string; code: string }> = Object.fromEntries(
  allTabs.map((item) => [item.key, { title: item.label, description: item.description, code: item.code }]),
)
