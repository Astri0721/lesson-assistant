const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const esc = (s: unknown) =>
  String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ESC[c] ?? c)

function inline(text: string): string {
  return esc(text)
    .replace(/==([^=\n]+)==/g, '<mark>$1</mark>')
    .replace(/\$\$([^$\n]+)\$\$/g, '<span class="math">$1</span>')
    .replace(/\$([^$\n]+)\$/g, '<span class="math">$1</span>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
}

/** Markdown → 安全 HTML（表格 / 🟡️高亮 / LaTeX / 列表 / 代码围栏） */
export function mdToHtml(md: string): string {
  const lines = String(md || '').split(/\r?\n/)
  const out: string[] = []
  let inFence = false
  let inList = false
  const FENCE_RE = /^```/
  const closeList = () => {
    if (inList) {
      out.push('</ul>')
      inList = false
    }
  }
  const cells = (s: string) =>
    String(s)
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim())
  const SEP_RE = /^\|[\s:\-|]+\|$/
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li] ?? ''
    if (FENCE_RE.test(line.trim())) {
      closeList()
      if (inFence) {
        out.push('</pre>')
        inFence = false
      } else {
        out.push('<pre>')
        inFence = true
      }
      continue
    }
    if (inFence) {
      out.push(esc(line))
      continue
    }
    if (/^\$\$[^$]+\$\$$/.test(line.trim())) {
      closeList()
      out.push('<div class="math-block">' + inline(line.trim()) + '</div>')
      continue
    }
    if (/^\|.+\|$/.test(line.trim())) {
      let k = li + 1
      while (k < lines.length && (lines[k] ?? '').trim() === '') k++
      if (k < lines.length && SEP_RE.test((lines[k] ?? '').trim())) {
        closeList()
        const head = cells(line)
        const rows: string[][] = []
        k += 1
        while (k < lines.length && /^\|.+\|$/.test((lines[k] ?? '').trim())) {
          rows.push(cells(lines[k] ?? ''))
          k++
        }
        out.push(
          '<table><thead><tr>' +
            head.map((c) => '<th>' + inline(c) + '</th>').join('') +
            '</tr></thead><tbody>' +
            rows.map((r) => '<tr>' + r.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') +
            '</tbody></table>',
        )
        li = k - 1
        continue
      }
    }
    if (/^###\s+/.test(line)) {
      closeList()
      out.push('<h3>' + inline(line.replace(/^###\s+/, '')) + '</h3>')
      continue
    }
    if (/^##\s+/.test(line)) {
      closeList()
      out.push('<h2>' + inline(line.replace(/^##\s+/, '')) + '</h2>')
      continue
    }
    if (/^#\s+/.test(line)) {
      closeList()
      out.push('<h2>' + inline(line.replace(/^#\s+/, '')) + '</h2>')
      continue
    }
    if (/^>\s?/.test(line)) {
      closeList()
      out.push('<blockquote>' + inline(line.replace(/^>\s?/, '')) + '</blockquote>')
      continue
    }
    if (/^\s*[-*]\s+/.test(line)) {
      if (!inList) {
        out.push('<ul>')
        inList = true
      }
      out.push('<li>' + inline(line.replace(/^\s*[-*]\s+/, '')) + '</li>')
      continue
    }
    if (line.trim() === '') {
      closeList()
      continue
    }
    closeList()
    out.push('<div>' + inline(line) + '</div>')
  }
  closeList()
  if (inFence) out.push('</pre>')
  return out.join('\n')
}
