import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Notice } from '../shared/types'

const MAX = 500

/** 所有系統通知的唯一入口，最新的在最前面 */
export class NoticeCenter {
  private items: Notice[] = []
  private seq = 0
  constructor(private file: string, private changed: () => void) {
    try { if (existsSync(file)) this.items = (JSON.parse(readFileSync(file, 'utf8')) as Notice[]).filter((n) => n && typeof n.id === 'string' && typeof n.text === 'string').slice(0, MAX) } catch { /* 壞掉就重新開始 */ }
  }
  list(): Notice[] { return this.items }
  unread(): number { return this.items.filter((n) => !n.read).length }
  add(n: Omit<Notice, 'id' | 'at' | 'read'>): Notice | null {
    // 同一個錯誤還沒看就不重複累加
    if (n.type === 'error' && this.items.some((x) => !x.read && x.type === 'error' && x.text === n.text)) return null
    const item: Notice = { ...n, id: `${Date.now().toString(36)}-${++this.seq}`, at: Date.now(), read: false }
    this.items = [item, ...this.items].slice(0, MAX)
    this.save()
    return item
  }
  mark(ids: string[] | 'all'): void {
    const set = ids === 'all' ? null : new Set(ids)
    if (!this.items.some((n) => !n.read && (!set || set.has(n.id)))) return
    this.items = this.items.map((n) => (!n.read && (!set || set.has(n.id)) ? { ...n, read: true } : n))
    this.save()
  }
  clear(type?: Notice['type']): void { this.items = type ? this.items.filter((n) => n.type !== type) : []; this.save() }
  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(`${this.file}.tmp`, JSON.stringify(this.items), 'utf8')
      renameSync(`${this.file}.tmp`, this.file)
    } catch { /* 寫入失敗仍保留在記憶體 */ }
    this.changed()
  }
}
