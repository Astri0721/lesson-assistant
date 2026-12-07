#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""md2docx.py <in.md> <out.docx> — 把受控 Markdown 转成 Word 文档（.docx）。

支持：标题 #/##/###、无序列表 -（含缩进层级）、引用 >、```代码块```、
**加粗** / *斜体* 内联、==🟡️高亮==（黄色底 + 加粗）、$...$ / $$...$$ 行内/块级
公式（等宽字体文本，不做 OMML 排版）、Markdown 管道表格（表头加粗 + Table Grid）；
忽略 ---、HTML 注释、空行。

特别地：```mermaid ... mindmap ... ``` 代码块会被解析成原生 Word 分级大纲
（根节点加粗 + 子节点分级项目符号）；其它 mermaid（flowchart/graph）与普通代码块
一样以 Consolas 文本段落呈现。
"""
import re
import sys

from docx import Document
from docx.shared import Pt, RGBColor
from docx.oxml.ns import qn
from docx.enum.text import WD_COLOR_INDEX

# 顺序很重要：$$..$$ 与 ==..== 必须先于 $..$ 与 **..**，否则会被拆坏。
_TOKEN_RE = re.compile(r'(\$\$[^$\n]+\$\$|==[^=\n]+==|\$[^$\n]+\$|\*\*[^*]+\*\*|\*[^*]+\*)')


def add_inline(paragraph, text):
    """解析 **bold** / *italic* / ==高亮== / $公式$ 并逐段添加 run。"""
    for tok in _TOKEN_RE.split(text):
        if not tok:
            continue
        if tok.startswith('$$') and tok.endswith('$$') and len(tok) >= 4:
            r = paragraph.add_run(tok[2:-2])
            r.font.name = 'Consolas'
            r.font.size = Pt(10)
        elif tok.startswith('==') and tok.endswith('==') and len(tok) >= 4:
            r = paragraph.add_run(tok[2:-2])
            r.bold = True
            r.font.highlight_color = WD_COLOR_INDEX.YELLOW
        elif tok.startswith('$') and tok.endswith('$') and len(tok) >= 2:
            r = paragraph.add_run(tok[1:-1])
            r.font.name = 'Consolas'
            r.font.size = Pt(10)
        elif tok.startswith('**') and tok.endswith('**') and len(tok) >= 4:
            r = paragraph.add_run(tok[2:-2])
            r.bold = True
        elif tok.startswith('*') and tok.endswith('*') and len(tok) >= 2 and not tok.startswith('**'):
            r = paragraph.add_run(tok[1:-1])
            r.italic = True
        else:
            paragraph.add_run(tok)


def _mindmap_text(s):
    """清洗 mindmap 节点行：去掉 root 前缀与 (( ))/[ ]/( )/{ } 包裹，返回纯文字。"""
    t = s.strip()
    t = re.sub(r'^root\s*', '', t)
    for _ in range(3):
        if t.startswith('((') and t.endswith('))'):
            t = t[2:-2].strip()
        elif t.startswith('))') and t.endswith('(('):
            t = t[2:-2].strip()
        elif t.startswith('[') and t.endswith(']'):
            t = t[1:-1].strip()
        elif t.startswith('(') and t.endswith(')'):
            t = t[1:-1].strip()
        elif t.startswith('{') and t.endswith('}'):
            t = t[1:-1].strip()
        else:
            break
    return t


def _is_mindmap(code_lines):
    first = next((ln.strip() for ln in code_lines if ln.strip()), '')
    return first.lower().startswith('mindmap')


def _render_mindmap(doc, lines):
    """把 mindmap 代码块渲染为 Word 分级大纲（根节点加粗，子节点分级列表）。"""
    nodes = []
    for ln in lines:
        s = ln.rstrip()
        if not s.strip():
            continue
        if s.strip().lower() == 'mindmap':
            continue
        indent = len(s) - len(s.lstrip(' '))
        text = _mindmap_text(s)
        if not text:
            continue
        nodes.append((indent, text))
    if not nodes:
        return
    root_indent = min(i for i, _ in nodes)
    root_idx = next(k for k, (i, _) in enumerate(nodes) if i == root_indent)
    p = doc.add_paragraph()
    r = p.add_run(nodes[root_idx][1])
    r.bold = True
    rest = [(i, t) for k, (i, t) in enumerate(nodes) if k != root_idx]
    if not rest:
        return
    indents = sorted(set(i for i, _ in rest))
    ind2lvl = {i: min(idx, 2) for idx, i in enumerate(indents)}
    styles = ['List Bullet', 'List Bullet 2', 'List Bullet 3']
    for i, t in rest:
        add_inline(doc.add_paragraph(style=styles[ind2lvl[i]]), t)


# ── Markdown 表格 ──


def _is_table_row(line):
    s = line.strip()
    return s.startswith('|') and s.endswith('|') and s.count('|') >= 2


def _is_table_sep(line):
    s = line.strip()
    if not (s.startswith('|') and s.endswith('|')):
        return False
    cells = [c.strip() for c in s.strip('|').split('|')]
    return len(cells) >= 1 and all(re.fullmatch(r':?-{1,}:?', c) for c in cells)


def _split_row(line):
    return [c.strip() for c in line.strip().strip('|').split('|')]


def _render_table(doc, header, rows):
    ncols = max([len(header)] + [len(r) for r in rows])
    table = doc.add_table(rows=len(rows) + 1, cols=ncols)
    table.style = 'Table Grid'
    for j in range(ncols):
        p = table.rows[0].cells[j].paragraphs[0]
        add_inline(p, header[j] if j < len(header) else '')
        for r in p.runs:
            r.bold = True
    for i, row in enumerate(rows):
        for j in range(ncols):
            p = table.rows[i + 1].cells[j].paragraphs[0]
            add_inline(p, row[j] if j < len(row) else '')
    # 表格后空一行，避免与下一段粘连
    doc.add_paragraph()


def convert(md_path, docx_path):
    with open(md_path, 'r', encoding='utf-8') as f:
        lines = f.read().split('\n')

    doc = Document()
    normal = doc.styles['Normal']
    normal.font.name = 'Calibri'
    normal.font.size = Pt(11)
    rpr = normal.element.get_or_add_rPr()
    rpr.get_or_add_rFonts().set(qn('w:eastAsia'), '宋体')

    i = 0
    in_code = False
    code_lines = []

    def flush_code():
        nonlocal in_code, code_lines
        if code_lines:
            if _is_mindmap(code_lines):
                _render_mindmap(doc, code_lines)
            else:
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Pt(18)
                for j, cl in enumerate(code_lines):
                    run = p.add_run((cl if j == 0 else '\n' + cl))
                    run.font.name = 'Consolas'
                    run.font.size = Pt(9)
        in_code = False
        code_lines = []

    while i < len(lines):
        line = lines[i]
        stripped = line.strip()

        if stripped.startswith('```'):
            if in_code:
                flush_code()
            else:
                in_code = True
                code_lines = []
            i += 1
            continue

        if in_code:
            code_lines.append(line)
            i += 1
            continue

        if stripped == '' or stripped == '---':
            i += 1
            continue
        if stripped.startswith('<!--') and stripped.endswith('-->'):
            i += 1
            continue

        # 表格：当前行是表格行、且下一个非空行是表头分隔行
        if _is_table_row(stripped):
            j = i + 1
            while j < len(lines) and lines[j].strip() == '':
                j += 1
            if j < len(lines) and _is_table_sep(lines[j]):
                header = _split_row(stripped)
                rows = []
                k = j + 1
                while k < len(lines) and _is_table_row(lines[k]):
                    rows.append(_split_row(lines[k]))
                    k += 1
                _render_table(doc, header, rows)
                i = k
                continue

        if stripped.startswith('### '):
            h = doc.add_heading('', level=3)
            add_inline(h, stripped[4:])
        elif stripped.startswith('## '):
            h = doc.add_heading('', level=2)
            add_inline(h, stripped[3:])
        elif stripped.startswith('# '):
            h = doc.add_heading('', level=1)
            add_inline(h, stripped[2:])
        elif stripped.startswith('- '):
            indent = len(line) - len(line.lstrip(' '))
            level = min(indent // 2 + 1, 3)
            style = 'List Bullet' if level == 1 else ('List Bullet 2' if level == 2 else 'List Bullet 3')
            p = doc.add_paragraph(style=style)
            add_inline(p, stripped[2:])
        elif stripped.startswith('> '):
            p = doc.add_paragraph()
            r = p.add_run(stripped[2:])
            r.italic = True
            r.font.color.rgb = RGBColor(0x55, 0x55, 0x55)
        else:
            p = doc.add_paragraph()
            add_inline(p, stripped)
        i += 1

    if in_code:
        flush_code()

    doc.save(docx_path)
    print('OK', docx_path)


if __name__ == '__main__':
    if len(sys.argv) < 3:
        print('usage: md2docx.py <in.md> <out.docx>', file=sys.stderr)
        sys.exit(2)
    convert(sys.argv[1], sys.argv[2])
