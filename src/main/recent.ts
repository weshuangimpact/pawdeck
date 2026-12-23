import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RecentProject } from '../shared/types'
import { folderKey, isDir } from './folders'
import { ANY_MARK } from './legacy'

const MAX = 8
/** 只認得 appendActivity 寫出的完整開頭，訊息內文裡類似的文字不會誤判 */
const HEAD = new RegExp(`<!-- ${ANY_MARK}:begin -->` + /\n## (\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)｜([^\n]*)\n\n- 資料夾：([^\n]+)\n- 耗時：[^\n]*\n- agent 最後訊息：\n\n/.source, 'g')
const END = new RegExp(`<!-- ${ANY_MARK}:end -->[\\s\\S]*$`)

export const firstLine = (body: string): string => body.replace(END, '').split('\n').map((l) => l.replace(/^[#>*\-\s|`]+/, '').trim()).find(Boolean)?.slice(0, 160) ?? ''

export function parseActivity(text: string): RecentProject[] {
  const src = text.replace(/\r\n/g, '\n')
  return [...src.matchAll(HEAD)].map((m) => {
    const [, y, mo, d, h, mi, s, title, cwd] = m
    const start = m.index + m[0].length
    const cut = title.indexOf('／'), note = cut < 0 ? title : title.slice(cut + 1)
    return { cwd, note: note === '（未填備註）' ? '' : note, at: new Date(+y, +mo - 1, +d, +h, +mi, +s).getTime(), text: firstLine(src.slice(start, start + 4000)) }
  })
}

/** 最近用過的資料夾：啟動時讀一次活動紀錄，之後隨新紀錄更新 */
export class RecentProjects {
  private items = new Map<string, RecentProject>()
  private shown: RecentProject[] | null = null

  async load(dir: string): Promise<void> {
    let files: string[] = []
    try { files = (await readdir(dir)).filter((f) => /^\d{4}-\d\d\.md$/.test(f)).sort().reverse() } catch { return /* 還沒有紀錄 */ }
    for (const f of files) {
      if (this.items.size >= MAX) break
      try { parseActivity(await readFile(join(dir, f), 'utf8')).forEach((p) => this.add(p)) } catch { /* 讀不到就略過這個月 */ }
    }
  }

  add(p: RecentProject): void {
    const key = folderKey(p.cwd), old = this.items.get(key)
    if (old && old.at > p.at) return
    this.items.set(key, p)
    this.shown = null
  }

  /** 已刪除的資料夾不列出。結果會快取，不必每次更新畫面都碰磁碟 */
  list(): RecentProject[] { return (this.shown ??= [...this.items.values()].filter((p) => isDir(p.cwd)).sort((a, b) => b.at - a.at).slice(0, MAX)) }
}
