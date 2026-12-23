import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Settings } from '../shared/types'
import type { Mail } from './mail'

interface Held { mail: Mail; label: string; at: number }

/** HH:MM 是否落在時段內；起點大於終點代表跨午夜 */
export function inQuiet(q: Settings['quiet'], now: Date): boolean {
  if (!q.enabled || q.from === q.to) return false
  const m = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))
  const n = now.getHours() * 60 + now.getMinutes(), a = m(q.from), b = m(q.to)
  return a < b ? n >= a && n < b : n >= a || n < b
}

/** 勿擾時段內先存起來（含磁碟，關掉程式也不會遺失），結束時合併成一封 */
export class MailGate {
  private held: Held[] = []
  private busy = false
  constructor(private file: string, private quiet: () => Settings['quiet'], private send: (m: Mail) => Promise<void>, private onError: (t: string) => void, private now = (): Date => new Date()) {
    try { if (existsSync(file)) this.held = JSON.parse(readFileSync(file, 'utf8')) as Held[] } catch { /* 略過 */ }
  }
  async deliver(mail: Mail, label: string): Promise<void> {
    if (!inQuiet(this.quiet(), this.now())) return this.send(mail)
    this.held.push({ mail, label, at: this.now().getTime() })
    this.save()
  }
  async flush(): Promise<void> {
    if (!this.held.length || this.busy || inQuiet(this.quiet(), this.now())) return
    this.busy = true
    const batch = this.held
    try {
      await this.send(digest(batch))
      this.held = this.held.slice(batch.length)
      this.save()
    } catch (e) {
      this.onError(`勿擾時段摘要信寄送失敗，稍後會再試（${(e as Error).message}）`)
    } finally { this.busy = false }
  }
  private save(): void {
    if (!this.held.length) { rmSync(this.file, { force: true }); return }
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(this.held), 'utf8')
  }
}

export function digest(held: Held[]): Mail {
  const time = (t: number): string => new Date(t).toLocaleString('zh-TW', { hour12: false })
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return {
    subject: `【勿擾時段摘要】${held.length} 則：${[...new Set(held.map((h) => h.label))].join('、')}`,
    text: held.map((h) => `===== ${h.mail.subject}（${time(h.at)}）=====\n\n${h.mail.text}`).join('\n\n'),
    html: `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"></head><body style="font-family:'Microsoft JhengHei','Segoe UI',sans-serif;font-size:15px;line-height:1.65;color:#1f2328">` +
      held.map((h) => `<h2 style="border-bottom:2px solid #4c8dff;padding-bottom:4px">${esc(h.mail.subject)}</h2><p style="color:#8a8f98;font-size:12px">${time(h.at)}</p>${/<body[^>]*>([\s\S]*)<\/body>/.exec(h.mail.html)?.[1] ?? ''}`).join('') + '</body></html>'
  }
}
