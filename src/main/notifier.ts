import { baseName } from '../shared/layout'
import type { AgentConfig, NoticeType, Settings } from '../shared/types'
import { buildMail, type Mail, type MailInfo } from './mail'
import type { Effect } from './stateMachine'
import { finalText, lastAssistantText, pendingTools } from './transcript'

const GAP_MS = 60_000

export interface NotifierDeps {
  settings: () => Settings
  /** 取得格子目前資訊；格子已移除時回傳 null */
  slot: (id: string) => { tab: string; agent: AgentConfig; attentionSeq: number } | null
  send: (mail: Mail, label: string) => Promise<void>
  onError: (text: string) => void
  gapMs?: number
  retryMs?: number
}

interface Job { info: MailInfo; valid: () => boolean }
interface Lane { nextAt: number; jobs: Job[]; timer: NodeJS.Timeout | null; attention: NodeJS.Timeout | null; sending: boolean }

/** 決定什麼時候寄信。同一格 60 秒內的第二封會延後寄出而不是丟掉。 */
export class Notifier {
  private lanes = new Map<string, Lane>()
  constructor(private d: NotifierDeps) {}

  private lane(id: string): Lane {
    let l = this.lanes.get(id)
    if (!l) this.lanes.set(id, (l = { nextAt: 0, jobs: [], timer: null, attention: null, sending: false }))
    return l
  }

  private enabled(id: string, type: NoticeType): boolean {
    return this.d.settings().channels[type] === 'both' && this.d.settings().emailEnabled && !!this.d.slot(id)?.agent.email
  }

  async handle(id: string, e: Effect): Promise<void> {
    const s = this.d.slot(id)
    if (!s) return
    const base = { tab: s.tab, note: s.agent.note, cwd: s.agent.cwd }
    if (e.type === 'turnEnd') {
      const took = e.start === null ? 0 : e.end - e.start
      if (!this.enabled(id, 'done') || took < this.d.settings().minTurnSec * 1000) return
      const body = (await finalText(e.payload)) || '（agent 這一輪沒有文字訊息）'
      this.enqueue(id, { info: { ...base, kind: '完成', start: e.start, end: e.end, body }, valid: () => true })
      return
    }
    const l = this.lane(id)
    if (l.attention) clearTimeout(l.attention)
    const still = (): boolean => this.d.slot(id)?.attentionSeq === e.seq
    l.attention = setTimeout(async () => {
      l.attention = null
      if (!still() || !this.enabled(id, 'decision')) return
      const p = e.payload
      const failure = p.hook_event_name === 'StopFailure'
      const parts = failure
        ? [`### agent 因錯誤停下：${p.error ?? '不明'}`, p.last_assistant_message, p.error_details]
        : [p.title, p.message, await pendingTools(p.transcript_path)]
      const recent = await lastAssistantText(p.transcript_path)
      if (recent && recent !== p.last_assistant_message) parts.push(`---\n\n${recent}`)
      const body = parts.filter((x) => x?.trim()).join('\n\n')
      this.enqueue(id, { info: { ...base, kind: '待決議', start: e.start, end: failure ? e.at : null, body }, valid: still })
    }, Math.max(0, e.at + this.d.settings().decisionSec * 1000 - Date.now()))
  }

  /** 久無動靜、異常結束；valid 為 false 時（例如已恢復動靜）就不寄 */
  warn(id: string, type: 'silent' | 'crash', start: number | null, body: string, valid: () => boolean = () => true): void {
    const s = this.d.slot(id)
    if (!s || !this.enabled(id, type)) return
    this.enqueue(id, { info: { tab: s.tab, note: s.agent.note, cwd: s.agent.cwd, kind: type === 'silent' ? '久無動靜' : '異常結束', start, end: type === 'crash' ? Date.now() : null, body }, valid })
  }

  private enqueue(id: string, job: Job): void {
    const l = this.lane(id)
    l.jobs = l.jobs.filter((j) => j.info.kind !== job.info.kind)
    l.jobs.push(job)
    this.pump(id)
  }

  private pump(id: string): void {
    const l = this.lane(id)
    if (l.sending || l.timer) return
    l.jobs = l.jobs.filter((j) => j.valid())
    if (!l.jobs.length) return
    const wait = l.nextAt - Date.now()
    if (wait > 0) {
      l.timer = setTimeout(() => { l.timer = null; this.pump(id) }, wait)
      return
    }
    const job = l.jobs.shift()!
    l.sending = true
    l.nextAt = Date.now() + (this.d.gapMs ?? GAP_MS)
    void this.deliver(buildMail(job.info), `${job.info.tab}／${job.info.note || baseName(job.info.cwd)}`).finally(() => { l.sending = false; this.pump(id) })
  }

  private async deliver(mail: Mail, label: string): Promise<void> {
    try {
      await this.d.send(mail, label)
    } catch {
      await new Promise((r) => setTimeout(r, this.d.retryMs ?? 15_000))
      try {
        await this.d.send(mail, label)
      } catch (e) {
        this.d.onError(`Email 寄送失敗：${mail.subject}（${(e as Error).message}）`)
      }
    }
  }

  dispose(): void {
    for (const l of this.lanes.values()) { if (l.timer) clearTimeout(l.timer); if (l.attention) clearTimeout(l.attention) }
    this.lanes.clear()
  }
}
