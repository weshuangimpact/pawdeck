import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { formatDuration } from '../shared/layout'

export interface ActivityEntry { tab: string; note: string; cwd: string; start: number | null; end: number; body: string }

const pad = (n: number): string => String(n).padStart(2, '0')

/** 只由 main process 以同步附加寫入，一筆寫完才會輪到下一筆 */
export function appendActivity(dir: string, e: ActivityEntry): string {
  const d = new Date(e.end)
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const file = join(dir, `${day.slice(0, 7)}.md`)
  mkdirSync(dir, { recursive: true })
  appendFileSync(file, `<!-- pawdeck:begin -->\n## ${day} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}｜${e.tab}／${e.note || '（未填備註）'}\n\n` +
    `- 資料夾：${e.cwd}\n- 耗時：${e.start === null ? '不明' : formatDuration(e.end - e.start)}\n- agent 最後訊息：\n\n${e.body}\n<!-- pawdeck:end -->\n\n`, 'utf8')
  return file
}
