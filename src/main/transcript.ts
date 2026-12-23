import { open } from 'node:fs/promises'

interface Block { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string }
interface Line { type?: string; isSidechain?: boolean; message?: { id?: string; content?: string | Block[] } }

const TAIL = 4 * 1024 * 1024

async function readLines(path: string, tail: number): Promise<{ lines: Line[]; whole: boolean }> {
  const fh = await open(path, 'r')
  try {
    const { size } = await fh.stat()
    const start = Math.max(0, size - tail)
    const buf = Buffer.alloc(size - start)
    await fh.read(buf, 0, buf.length, start)
    const rows = buf.toString('utf8').split('\n')
    if (start > 0) rows.shift() // 第一行可能被切斷
    const lines: Line[] = []
    for (const r of rows) {
      if (!r.trim()) continue
      try { lines.push(JSON.parse(r) as Line) } catch { /* 正在寫入的半行 */ }
    }
    return { lines: lines.filter((l) => !l.isSidechain), whole: start === 0 }
  } finally {
    await fh.close()
  }
}

const blocks = (l: Line): Block[] => (Array.isArray(l.message?.content) ? l.message.content : [])

function findLastText(lines: Line[]): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].type !== 'assistant' || !blocks(lines[i]).some((b) => b.type === 'text' && b.text?.trim())) continue
    // 同一則訊息的多個區塊會拆成多行，以 message.id 併回
    const id = lines[i].message?.id
    const group = id ? lines.filter((l) => l.type === 'assistant' && l.message?.id === id) : [lines[i]]
    return group.flatMap(blocks).filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n\n')
  }
  return ''
}

/** 最近一則 assistant 文字訊息全文 */
export async function lastAssistantText(path: string | undefined): Promise<string> {
  if (!path) return ''
  try {
    const first = await readLines(path, TAIL)
    const text = findLastText(first.lines)
    return text || first.whole ? text : findLastText((await readLines(path, Number.MAX_SAFE_INTEGER)).lines)
  } catch {
    return ''
  }
}

/** Stop 事件的最後訊息全文；欄位為空才改讀 transcript */
export async function finalText(p: { last_assistant_message?: string; transcript_path?: string }): Promise<string> {
  return p.last_assistant_message?.trim() ? p.last_assistant_message : lastAssistantText(p.transcript_path)
}

const fence = (s: string): string => {
  const longest = Math.max(2, ...[...s.matchAll(/`+/g)].map((m) => m[0].length))
  const f = '`'.repeat(longest + 1)
  return `${f}\n${s}\n${f}`
}

interface Question { question?: string; header?: string; multiSelect?: boolean; options?: { label?: string; description?: string }[] }

export function describeTool(name: string, input: Record<string, unknown>): string {
  if (name === 'AskUserQuestion' && Array.isArray(input.questions)) {
    return (input.questions as Question[]).map((q) => {
      const opts = (q.options ?? []).map((o, i) => `${i + 1}. **${o.label ?? ''}**${o.description ? `：${o.description}` : ''}`)
      return `### ${q.question ?? q.header ?? '問題'}${q.multiSelect ? '（可複選）' : ''}\n\n${opts.join('\n')}`
    }).join('\n\n')
  }
  if (name === 'ExitPlanMode' && typeof input.plan === 'string') return `### 計畫待核准\n\n${input.plan}`
  const fields = Object.entries(input).map(([k, v]) => {
    const s = typeof v === 'string' ? v : JSON.stringify(v, null, 2)
    return `${k}：\n\n${fence(s)}`
  })
  return `### 要授權的工具：${name}\n\n${fields.join('\n\n')}`
}

/** 還沒有結果的工具呼叫＝正在等授權或等回答的那幾個 */
export async function pendingTools(path: string | undefined): Promise<string> {
  if (!path) return ''
  try {
    const { lines } = await readLines(path, TAIL)
    const done = new Set(lines.flatMap(blocks).filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id))
    let from = lines.length - 1
    while (from > 0 && !(lines[from].type === 'user' && typeof lines[from].message?.content === 'string')) from--
    return lines.slice(from).flatMap(blocks)
      .filter((b) => b.type === 'tool_use' && !done.has(b.id))
      .map((b) => describeTool(b.name ?? '', b.input ?? {})).join('\n\n')
  } catch {
    return ''
  }
}
