import { SeqTracker } from './heartbeat'
import type { SlotRuntime, SlotStatus } from '../shared/types'

/** Claude Code hook 的 stdin JSON（只列有用到的欄位） */
export interface HookPayload {
  hook_event_name: string
  session_id?: string
  transcript_path?: string
  cwd?: string
  source?: string
  reason?: string
  notification_type?: string
  message?: string
  title?: string
  last_assistant_message?: string
  error?: string
  error_details?: string
  agent_id?: string
  [k: string]: unknown
}

export interface SlotMachine extends SlotRuntime {
  sessionId: string | null
  /** agent 在格子裡自己又開的 claude（例如 claude -p），事件一律忽略 */
  nested: Set<string>
  lastEventAt: number
  /** 進入等待授權後使用者有沒有在這格按過鍵 */
  inputSinceAttention: boolean
  /** 每次進入需要處理的狀態就加一，寄信計時器用來判斷是不是同一次 */
  attentionSeq: number
  /** 這次啟動的識別碼，用來丟掉重新啟動前的舊事件 */
  run: string
  /** 有 claude session 開著：收到 SessionStart 之後、SessionEnd／Stop 之前 */
  open: boolean
  seq: SeqTracker
  /** 等待第一個 hook 的起算時間；null＝不檢查或已接上 */
  wireFrom: number | null
}

export type Effect =
  | { type: 'turnEnd'; start: number | null; end: number; payload: HookPayload }
  | { type: 'attention'; seq: number; at: number; start: number | null; payload: HookPayload }

export function newMachine(status: SlotStatus, now = Date.now()): SlotMachine {
  return {
    status, alive: false, generation: 0, turnStart: null, lastTurnMs: null, statusSince: now, needLogin: false, waitKind: null,
    lastActivity: now, lost: 0, hookless: false, run: '', open: false, seq: new SeqTracker(), wireFrom: null,
    sessionId: null, nested: new Set(), lastEventAt: 0, inputSinceAttention: false, attentionSeq: 0
  }
}

export function setStatus(m: SlotMachine, status: SlotStatus, at: number): void {
  if (m.status !== status) {
    m.status = status
    m.statusSince = at
  }
}

const PERMISSION = new Set(['permission_prompt'])
const NEEDS_INPUT = new Set(['agent_needs_input', 'elicitation_dialog', 'elicitation_url_dialog', 'quota_auto_resume_stale', 'quota_auto_resume_disabled'])
const RESUMED = new Set(['elicitation_complete', 'elicitation_response', 'quota_auto_resume_fired'])
const SURVEY = /how is claude doing|rate (this|your) session|session feedback/i

/** 套用一個 hook 事件。at 是 relay 程序啟動的時間：hook 為非同步，抵達順序不保證等於發生順序。 */
export function applyHook(m: SlotMachine, p: HookPayload, at: number): Effect[] {
  const ev = p.hook_event_name
  const sid = p.session_id ?? null
  const busy = m.status === 'working' || m.status === 'permission' || m.status === 'silent'

  if (sid && m.nested.has(sid)) {
    if (ev === 'SessionEnd') m.nested.delete(sid)
    return []
  }
  if (sid && m.sessionId && sid !== m.sessionId && busy && at >= m.lastEventAt &&
      ev === 'SessionStart' && (p.source === 'startup' || p.source === undefined)) {
    m.nested.add(sid)
    return []
  }

  const stale = at < m.lastEventAt
  if (stale) {
    // 晚到的 Stop 不改狀態，但結果一定要通知
    return ev === 'Stop' ? [{ type: 'turnEnd', start: m.turnStart, end: at, payload: p }] : []
  }

  const attention = (status: 'permission' | 'waiting'): Effect[] => {
    m.inputSinceAttention = false
    m.attentionSeq++
    setStatus(m, status, at)
    if (status === 'waiting') m.waitKind = 'input'
    return [{ type: 'attention', seq: m.attentionSeq, at, start: m.turnStart, payload: p }]
  }
  const work = (): void => {
    if (m.turnStart === null) m.turnStart = at
    m.attentionSeq++
    setStatus(m, 'working', at)
  }
  const endTurn = (): number | null => {
    const start = m.turnStart
    if (start !== null) m.lastTurnMs = at - start
    m.turnStart = null
    m.attentionSeq++
    return start
  }

  if (ev === 'Notification') {
    const type = p.notification_type ?? ''
    if (SURVEY.test(`${p.title ?? ''} ${p.message ?? ''}`)) return []
    if (PERMISSION.has(type)) { m.lastEventAt = at; return attention('permission') }
    if (NEEDS_INPUT.has(type)) { m.lastEventAt = at; return attention('waiting') }
    if (RESUMED.has(type)) { m.lastEventAt = at; work(); return [] }
    // 沒收到 Stop 就閒置了（例如被中斷）：改正狀態但不寄信
    if (type === 'idle_prompt' && (m.status === 'working' || m.status === 'silent')) { m.lastEventAt = at; endTurn(); setStatus(m, 'waiting', at); m.waitKind = 'interrupted' }
    return []
  }

  m.lastEventAt = at
  if (sid) m.sessionId = sid
  m.open = ev !== 'SessionEnd' && ev !== 'Stop'
  switch (ev) {
    case 'SessionStart':
      if (p.source === 'compact') return [] // 壓縮對話發生在一輪之中，不是新的開始
      m.turnStart = null
      m.attentionSeq++
      m.needLogin = false
      setStatus(m, 'idle', at)
      return []
    case 'UserPromptSubmit':
      if (!busy) m.turnStart = at
      work()
      return []
    case 'PostToolUse':
      // 背景子 agent 的工具完成，不代表畫面上那個授權已處理
      if (m.status === 'permission' && p.agent_id && !m.inputSinceAttention) return []
      if (m.status !== 'working') work()
      return []
    case 'Stop': {
      const start = endTurn()
      setStatus(m, 'waiting', at)
      m.waitKind = 'done'
      return [{ type: 'turnEnd', start, end: at, payload: p }]
    }
    case 'StopFailure': {
      const start = m.turnStart
      endTurn()
      return attention('waiting').map((e) => ({ ...e, start }))
    }
    case 'Interrupt':
      endTurn()
      setStatus(m, 'waiting', at)
      m.waitKind = 'interrupted'
      return []
    case 'SessionEnd':
      endTurn()
      setStatus(m, p.reason === 'clear' || p.reason === 'resume' ? 'idle' : 'ended', at)
      return []
  }
  return []
}

/** 畫面判讀輔助：使用者按鍵後授權選單已從畫面消失，表示已作答，工具可能要跑很久才有 PostToolUse */
export function promptDismissed(m: SlotMachine, at: number): boolean {
  if (m.status !== 'permission' || !m.inputSinceAttention) return false
  m.attentionSeq++
  setStatus(m, 'working', at)
  return true
}
