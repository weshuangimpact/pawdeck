import { clampCount, composeCommand, continueCommand, formatDuration, isClaudeCommand, isProtected, pickRemovals, baseName, safeFolderName } from '../shared/layout'
import { STATUS_TEXT, type Action, type ActionResult, type AgentConfig, type AppError, type AuthState, type Config, type HooksState, type Notice, type Settings, type SlotConfig, type Snapshot, type TabConfig } from '../shared/types'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { createFolder, ensureRoot, folderKey, isDir, removeEmpty } from './folders'
import type { BeatSlot } from './heartbeat'
import { HELPER_ID } from './helper'
import { cleanLimits, newSlot, newTab } from './config'
import type { HooksInstaller } from './hooksInstaller'
import { applyHook, newMachine, promptDismissed, setStatus, type Effect, type HookPayload, type SlotMachine } from './stateMachine'

export interface DeckDeps {
  save: (c: Config) => void
  changed: () => void
  pty: {
    start: (id: string, o: { cwd: string; command: string; cols: number; rows: number; env: Record<string, string> }) => void
    kill: (id: string) => void
    write: (id: string, data: string) => void
    recent: (id: string) => string
  }
  slotEnv: (id: string, run: string) => Record<string, string>
  hooks: HooksInstaller
  effect: (slot: string, e: Effect) => void
  readAuth: () => Promise<AuthState>
  encrypt: (s: string) => string
  testMail: () => Promise<void>
  /** 寫好小幫手設定並回傳啟動指令 */
  helperCommand: (root: string, extraDirs: string[]) => string
  log: (t: string) => void
  notify: (n: Omit<Notice, 'id' | 'at' | 'read'>) => void
  /** 某一格久無動靜或異常結束，寄信用 */
  warn: (slot: string, type: 'silent' | 'crash', start: number | null, text: string, valid?: () => boolean) => void
  wireMs?: number
  extra: () => Pick<Snapshot, 'awake' | 'usage' | 'unread' | 'alert' | 'paths' | 'recent'>
}

const REOPEN_MS = 10_000
/** 首頁內嵌的登入終端機 */
export const LOGIN_ID = 'login'

/** 分頁、格子與狀態的唯一來源；畫面端只送動作、收快照 */
export class Deck {
  readonly machines = new Map<string, SlotMachine>()
  private errors: AppError[] = []
  private auth: AuthState = { checked: false, loggedIn: false }
  private hooksState: HooksState
  private closed: { tab: TabConfig; index: number; timer: NodeJS.Timeout } | null = null
  private errorSeq = 0
  private recovery: Snapshot['recovery'] = null

  constructor(readonly config: Config, private d: DeckDeps) {
    for (const t of config.tabs) for (const s of t.slots) this.machines.set(s.id, newMachine(s.agent ? 'stopped' : 'empty'))
    for (const id of [HELPER_ID, LOGIN_ID]) this.machines.set(id, newMachine('stopped'))
    this.hooksState = d.hooks.status()
  }

  snapshot(): Snapshot {
    const runtime: Snapshot['runtime'] = {}
    for (const [id, m] of this.machines) {
      runtime[id] = { status: m.status, alive: m.alive, generation: m.generation, turnStart: m.turnStart, lastTurnMs: m.lastTurnMs, statusSince: m.statusSince, needLogin: m.needLogin, waitKind: m.waitKind, lastActivity: m.lastActivity, lost: m.lost, hookless: m.hookless }
    }
    const c = this.config
    return {
      settings: c.settings, hasSmtpPassword: !!c.smtpPasswordEnc, tabs: c.tabs, activeTab: c.activeTab, runtime,
      errors: this.errors, hooks: this.hooksState, auth: this.auth, canReopenTab: !!this.closed, helper: runtime[HELPER_ID], login: runtime[LOGIN_ID], recovery: this.recovery, ...this.d.extra()
    }
  }

  findSlot(id: string): { tab: TabConfig; slot: SlotConfig; index: number } | null {
    for (const tab of this.config.tabs) {
      const index = tab.slots.findIndex((s) => s.id === id)
      if (index >= 0) return { tab, slot: tab.slots[index], index }
    }
    return null
  }

  busySlots(): string[] {
    return this.names((m) => m.status === 'working' || m.status === 'permission' || m.status === 'silent')
  }

  private names(match: (m: SlotMachine) => boolean): string[] {
    return this.config.tabs.flatMap((t) => t.slots.filter((s) => match(this.machines.get(s.id)!)).map((s) => `${t.name}／${this.label(s, t)}`))
  }

  private label(s: SlotConfig, t: TabConfig): string {
    return s.agent ? s.agent.note || baseName(s.agent.cwd) : `第 ${t.slots.indexOf(s) + 1} 格`
  }

  private commit(): void { this.d.save(this.config); this.d.changed() }

  addError(text: string): void {
    this.d.log(text)
    this.d.notify({ type: 'error', source: '', text, important: true })
    this.errors = [...this.errors.filter((e) => e.text !== text), { id: `e${++this.errorSeq}`, at: Date.now(), text }].slice(-20)
    this.d.changed()
  }

  /** 可以先關掉的閒置格子：閒置、已結束、等你回覆超過 30 分鐘。只列出，不做任何動作 */
  idleSlots(now = Date.now()): string[] {
    return this.config.tabs.flatMap((t) => t.slots).filter((s) => {
      const m = this.machines.get(s.id)!
      return s.agent && m.alive && (m.status === 'idle' || m.status === 'ended' || (m.status === 'waiting' && now - m.statusSince > 30 * 60_000))
    }).map((s) => s.id)
  }

  where(id: string): { source: string; tab: string; slot: string } | null {
    const f = this.findSlot(id)
    return f?.slot.agent ? { source: `${f.tab.name}／${this.label(f.slot, f.tab)}`, tab: f.tab.id, slot: id } : null
  }

  /** 有輸出或收到事件 */
  touch(id: string, now = Date.now()): void {
    const m = this.machines.get(id)
    if (!m?.alive) return
    const quiet = now - m.lastActivity
    m.lastActivity = now
    if (m.status !== 'silent') return
    setStatus(m, 'working', now)
    const at = this.where(id)
    if (at) this.d.notify({ type: 'silent', ...at, text: `恢復動靜（沉默了 ${formatDuration(quiet)}）`, important: false })
    this.d.changed()
  }

  /** 定期檢查：久無動靜、hooks 沒接上、事件遺失 */
  tick(now = Date.now()): void {
    let dirty = false
    for (const [id, m] of this.machines) {
      const at = m.alive ? this.where(id) : null
      if (!at) continue
      const limit = (this.findSlot(id)!.slot.agent!.silentMin ?? this.config.settings.silentMin) * 60_000
      if (m.status === 'working' && limit > 0 && now - m.lastActivity >= limit) {
        setStatus(m, 'silent', now)
        dirty = true
        const text = `已經 ${formatDuration(now - m.lastActivity)}沒有任何動靜。不一定是當機，長時間編譯或測試也可能這麼安靜，請看一下。`
        this.d.notify({ type: 'silent', ...at, text, important: true })
        this.d.warn(id, 'silent', m.turnStart, text, () => m.status === 'silent')
      }
      const wire = this.d.wireMs ?? 30_000
      if (m.wireFrom !== null && !m.needLogin && now - m.wireFrom >= wire && m.lastActivity > m.wireFrom) {
        const out = this.d.pty.recent(id)
        if (/trust/i.test(out) && !m.inputSinceAttention) continue // 停在資料夾信任提示，claude 還沒真正開始
        // eslint-disable-next-line no-control-regex
        if (/didn'?t\s*start\s*because/i.test(out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ' '))) { m.wireFrom = null; continue } // 使用者選擇不信任，claude 沒有啟動
        m.wireFrom = null
        m.hookless = dirty = true
        this.d.notify({ type: 'error', ...at, text: `claude 啟動後 ${Math.round(wire / 1000)} 秒內沒有收到任何 hook 事件，這一格的 hooks 沒接上，狀態與通知都不會準。`, important: true, action: 'hooks' })
      }
      const first = m.lost === 0
      if (m.seq.tick(now)) {
        dirty = true
        if (first) this.d.notify({ type: 'error', ...at, text: `遺失 ${m.seq.lost} 個事件，這一格顯示的狀態可能不準。`, important: false })
        this.d.log(`${at.source}：累計遺失 ${m.seq.lost} 個事件`)
      }
      if (m.lost !== m.seq.lost) { m.lost = m.seq.lost; dirty = true }
    }
    if (dirty) this.d.changed()
  }

  /** 休眠的時間不算沉默 */
  slept(ms: number): void {
    const now = Date.now()
    const cut = this.names((m) => m.status === 'working' || m.status === 'silent')
    for (const m of this.machines.values()) {
      m.lastActivity = Math.min(now, m.lastActivity + ms)
      if (m.wireFrom !== null) m.wireFrom = Math.min(now, m.wireFrom + ms)
    }
    const min = Math.max(1, Math.round(ms / 60_000))
    this.d.notify({ type: 'lost', source: '', text: `電腦休眠了 ${min} 分鐘，期間 ${cut.length} 格 agent 中斷${cut.length ? `：${cut.join('、')}` : ''}`, important: cut.length > 0 })
    void this.refreshAuth()
  }

  /** 心跳檔用的各格摘要 */
  summary(): BeatSlot[] {
    return this.config.tabs.flatMap((t) => t.slots.filter((s) => s.agent && this.running(s.id))
      .map((s) => ({ id: s.id, label: `${t.name}／${this.label(s, t)}`, folder: s.agent!.cwd, status: STATUS_TEXT[this.machines.get(s.id)!.status] })))
  }

  setRecovery(reason: string, at: number, ids: string[]): void {
    const slots = ids.filter((id) => this.findSlot(id)?.slot.agent)
    this.recovery = slots.length ? { reason, at, slots } : null
    this.d.changed()
  }

  hook(slotId: string, p: HookPayload, at: number, meta: { seq: number; run: string } = { seq: 0, run: '' }): void {
    const m = this.machines.get(slotId)
    if (!m || (meta.run && meta.run !== m.run)) return
    // PTY 剛結束時，最後的 SessionEnd／Stop 可能還在路上
    if (!m.alive) { if (p.hook_event_name === 'SessionEnd' || p.hook_event_name === 'Stop') m.open = false; return }
    m.seq.see(meta.seq, Date.now())
    m.wireFrom = null
    m.hookless = false
    this.touch(slotId)
    const effects = applyHook(m, p, at)
    this.d.changed()
    for (const e of effects) this.d.effect(slotId, e)
  }

  /** 信件真的寄出去了 */
  mailOk(): void {
    this.config.settings = { ...this.config.settings, mailOkAt: Date.now() }
    this.commit()
  }

  private stopExtra(id: string): void {
    const m = newMachine('stopped')
    m.generation = this.machines.get(id)!.generation
    this.kill(id)
    this.machines.set(id, m)
    this.d.changed()
  }

  ptyExit(id: string, code = 0): void {
    const m = this.machines.get(id)
    if (!m) return
    // 登入流程結束：更新登入狀態，成功就收起終端機，失敗則留著畫面讓使用者看原因
    if (id === LOGIN_ID) {
      m.alive = false
      setStatus(m, 'ended', Date.now())
      void this.refreshAuth().then((a) => { if (a.loggedIn && this.machines.get(id) === m) this.stopExtra(id) })
      this.d.changed()
      return
    }
    const busy = m.status === 'working' || m.status === 'permission' || m.status === 'silent', start = m.turnStart
    m.alive = false
    m.turnStart = null
    m.attentionSeq++
    setStatus(m, 'ended', Date.now())
    const alarm = (): void => {
      const at = this.where(id)
      if (!at || this.machines.get(id) !== m) return
      const text = `程序異常結束（代碼 ${code}）${busy ? '，當時還在執行' : ''}。可以重新啟動這一格，或以 --continue 續接。`
      this.d.notify({ type: 'crash', ...at, text, important: true })
      this.d.warn(id, 'crash', start, text)
    }
    if (code !== 0 || busy) alarm()
    // 正常關閉 claude 後馬上關 PowerShell：SessionEnd 由另一個程序送來，稍等它抵達
    else if (m.open) setTimeout(() => { if (m.open) alarm() }, 2500)
    this.d.changed()
  }

  userInput(id: string, data: string): void {
    const m = this.machines.get(id)
    // 終端機自動回覆的控制序列（游標位置、焦點）不算使用者按鍵
    // eslint-disable-next-line no-control-regex
    if (m && !/^\x1b\[(\?|>|I$|O$|\d+;\d+R)/.test(data)) { m.inputSinceAttention = true; if (m.wireFrom !== null && /\r/.test(data)) m.wireFrom = Date.now() }
    this.d.pty.write(id, data)
  }

  promptGone(id: string): void {
    const m = this.machines.get(id)
    if (m && promptDismissed(m, Date.now())) this.d.changed()
  }

  private start(slot: Pick<SlotConfig, 'id'> & { agent: Pick<AgentConfig, 'cwd'> | null }, command: string): ActionResult {
    const a = slot.agent
    if (!a) return { ok: false, error: '這是空格' }
    if (!isDir(a.cwd)) return { ok: false, error: `資料夾不存在：${a.cwd}` }
    const prev = this.machines.get(slot.id)
    const m = newMachine('idle')
    m.alive = true
    m.generation = (prev?.generation ?? 0) + 1
    m.attentionSeq = (prev?.attentionSeq ?? 0) + 1
    m.run = randomUUID().slice(0, 12)
    if (isClaudeCommand(command) && !/\bauth\s+login\b/.test(command)) m.wireFrom = Date.now()
    try {
      this.d.pty.start(slot.id, { cwd: a.cwd, command, cols: 120, rows: 30, env: this.d.slotEnv(slot.id, m.run) })
    } catch (e) {
      return { ok: false, error: `無法啟動 PowerShell：${(e as Error).message}` }
    }
    this.machines.set(slot.id, m)
    if (isClaudeCommand(command) && !/\bauth\s+login\b/.test(command)) {
      void this.refreshAuth().then((auth) => {
        if (auth.checked && !auth.loggedIn && this.machines.get(slot.id) === m) { m.needLogin = true; this.d.changed() }
      })
    }
    return { ok: true, id: slot.id }
  }

  async refreshAuth(): Promise<AuthState> {
    const was = this.auth
    this.auth = await this.d.readAuth()
    if (this.auth.checked && !this.auth.loggedIn && (!was.checked || was.loggedIn)) this.d.notify({ type: 'error', source: '', text: 'Claude 尚未登入或登入已失效，請到首頁的「開始使用」登入', important: true })
    if (this.auth.loggedIn) for (const m of this.machines.values()) m.needLogin = false
    this.d.changed()
    return this.auth
  }

  /** 已有其他格的 agent 在同一個資料夾執行 */
  private sharing(cwd: string, except: string): { name: string; status: string }[] {
    const key = folderKey(cwd)
    return this.config.tabs.flatMap((t) => t.slots
      .filter((s) => s.id !== except && s.agent && this.running(s.id) && folderKey(s.agent.cwd) === key)
      .map((s) => ({ name: `${t.name}／${this.label(s, t)}`, status: STATUS_TEXT[this.machines.get(s.id)!.status] })))
  }

  private running(id: string): boolean {
    const m = this.machines.get(id)
    return !!m?.alive && m.status !== 'ended'
  }

  /** 定期檢查 hooks 是否被其他程式改掉；有變化才回報 */
  checkHooks(first = false): void {
    const now = this.d.hooks.status()
    if (!first && JSON.stringify(now) === JSON.stringify(this.hooksState)) return
    const lost = this.config.settings.hooksWanted && !now.installed && (first || this.hooksState.installed || now.issues.length > this.hooksState.issues.length)
    this.hooksState = now
    if (lost) this.d.notify({ type: 'error', source: '', text: `hooks 被移除或改動，狀態偵測可能失效：${now.error ?? (now.issues.join('；') || 'settings.json 裡已沒有 PawDeck 的項目')}`, important: true, action: 'hooks' })
    this.d.changed()
  }

  /** 匯入備份：結束所有程序後整份換掉。同一個 SMTP 帳號才沿用已存的密碼 */
  replaceConfig(next: Config): void {
    const c = this.config, same = next.settings.smtp.host === c.settings.smtp.host && next.settings.smtp.user === c.settings.smtp.user
    for (const id of [...this.machines.keys()]) this.drop({ id, agent: null })
    next.settings.hooksWanted = c.settings.hooksWanted
    next.settings.mailOkAt = same ? c.settings.mailOkAt : 0
    Object.assign(c, { settings: next.settings, tabs: next.tabs, activeTab: next.activeTab, smtpPasswordEnc: same ? c.smtpPasswordEnc : '' })
    for (const t of c.tabs) for (const s of t.slots) this.machines.set(s.id, newMachine(s.agent ? 'stopped' : 'empty'))
    for (const id of [HELPER_ID, LOGIN_ID]) this.machines.set(id, newMachine('stopped'))
    this.commit()
  }

  private kill(id: string): void { this.d.pty.kill(id) }

  private confirmList(tab: TabConfig, slots: SlotConfig[]): { name: string; status: string }[] {
    return slots.filter((s) => isProtected(s, this.machines.get(s.id)))
      .map((s) => ({ name: `第 ${tab.slots.indexOf(s) + 1} 格：${this.label(s, tab)}`, status: STATUS_TEXT[this.machines.get(s.id)!.status] }))
  }

  private drop(s: SlotConfig): void { this.kill(s.id); this.machines.delete(s.id) }

  private tabOf(id: string): TabConfig {
    const t = this.config.tabs.find((x) => x.id === id)
    if (!t) throw new Error('找不到分頁')
    return t
  }

  private slotOf(id: string): { tab: TabConfig; slot: SlotConfig; index: number } {
    const s = this.findSlot(id)
    if (!s) throw new Error('找不到格子')
    return s
  }

  /** 先開新分頁再放進第一格；沒成功（或還要確認）就當作沒開過 */
  private async inNewTab(put: (slot: string) => Promise<ActionResult>): Promise<ActionResult> {
    const c = this.config, before = c.activeTab
    await this.run({ type: 'addTab' })
    const tab = this.tabOf(c.activeTab)
    const r = await put(tab.slots[0].id)
    if ('ok' in r && r.ok) return r
    tab.slots.forEach((s) => this.drop(s))
    c.tabs.splice(c.tabs.indexOf(tab), 1)
    c.activeTab = before
    this.commit()
    return r
  }

  async dispatch(a: Action): Promise<ActionResult> {
    try {
      return await this.run(a)
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  }

  private async run(a: Action): Promise<ActionResult> {
    const c = this.config
    const ok: ActionResult = { ok: true }
    switch (a.type) {
      case 'addTab': {
        const used = new Set(c.tabs.map((t) => t.name))
        let n = c.tabs.length + 1
        while (used.has(`分頁 ${n}`)) n++
        const tab = newTab(`分頁 ${n}`, c.settings)
        tab.slots.forEach((s) => this.machines.set(s.id, newMachine('empty')))
        c.tabs.push(tab)
        c.activeTab = tab.id
        this.commit()
        return { ok: true, id: tab.id }
      }
      case 'renameTab': this.tabOf(a.tab).name = a.name.trim() || this.tabOf(a.tab).name; this.commit(); return ok
      case 'moveTab': {
        const t = this.tabOf(a.tab)
        c.tabs.splice(c.tabs.indexOf(t), 1)
        c.tabs.splice(Math.max(0, Math.min(a.to, c.tabs.length)), 0, t)
        this.commit()
        return ok
      }
      case 'selectTab': c.activeTab = this.tabOf(a.tab).id; this.commit(); return ok
      case 'closeTab': {
        const t = this.tabOf(a.tab)
        const running = t.slots.filter((s) => this.machines.get(s.id)!.alive && this.machines.get(s.id)!.status !== 'ended')
        const confirm = this.confirmList(t, running)
        if (confirm.length && !a.force) return { kind: 'running', confirm }
        const index = c.tabs.indexOf(t)
        t.slots.forEach((s) => this.drop(s))
        c.tabs.splice(index, 1)
        if (this.closed) clearTimeout(this.closed.timer)
        this.closed = { tab: t, index, timer: setTimeout(() => { this.closed = null; this.d.changed() }, REOPEN_MS) }
        if (c.activeTab === t.id) c.activeTab = c.tabs[Math.min(index, c.tabs.length - 1)]?.id ?? ''
        this.commit()
        return ok
      }
      case 'reopenTab': {
        if (!this.closed) return { ok: false, error: '已超過 10 秒，無法還原' }
        const { tab, index, timer } = this.closed
        clearTimeout(timer)
        this.closed = null
        tab.slots.forEach((s) => this.machines.set(s.id, newMachine(s.agent ? 'stopped' : 'empty')))
        c.tabs.splice(index, 0, tab)
        c.activeTab = tab.id
        this.commit()
        return ok
      }
      case 'resizeTab': {
        const t = this.tabOf(a.tab)
        const count = clampCount(a.count)
        if (count > t.slots.length) {
          while (t.slots.length < count) {
            const s = newSlot()
            this.machines.set(s.id, newMachine('empty'))
            t.slots.push(s)
          }
        } else {
          const gone = pickRemovals(t.slots, Object.fromEntries(this.machines), count)
          const confirm = this.confirmList(t, gone)
          if (confirm.length && !a.force) return { kind: 'running', confirm }
          gone.forEach((s) => this.drop(s))
          t.slots = t.slots.filter((s) => !gone.includes(s))
        }
        this.commit()
        return ok
      }
      case 'setTabCols': this.tabOf(a.tab).cols = Math.max(0, Math.min(16, Math.round(a.cols) || 0)); this.commit(); return ok
      case 'createAgent': {
        const { slot } = this.slotOf(a.slot)
        if (slot.agent) return { ok: false, error: '這一格已經有 agent' }
        let cwd = a.agent.cwd
        if (a.newTask !== undefined) {
          const root = c.settings.workRoot
          if (!root || !isDir(root)) return { ok: false, error: '請先在首頁的「開始使用」選擇工作根目錄' }
          const name = safeFolderName(a.newTask)
          if (!name) return { ok: false, error: '請輸入可以當資料夾名稱的任務名稱' }
          cwd = join(root, name)
          if (!createFolder(cwd)) return { ok: false, error: `「${name}」已經存在，請改名，或改用既有資料夾。`, exists: cwd }
        } else {
          if (!isDir(cwd)) return { ok: false, error: `資料夾不存在：${cwd}` }
          const shared = this.sharing(cwd, slot.id)
          if (shared.length && !a.allowShared) return { kind: 'shared', confirm: shared }
        }
        slot.agent = { ...a.agent, cwd, note: a.agent.note.trim() || (a.newTask ?? '').trim() }
        const r = this.start(slot, a.agent.command)
        if ('error' in r) {
          slot.agent = null
          if (a.newTask !== undefined) removeEmpty(cwd)
        }
        this.commit()
        return r
      }
      case 'updateAgent': {
        const { slot } = this.slotOf(a.slot)
        if (!slot.agent) return { ok: false, error: '這是空格' }
        const patch: Partial<AgentConfig> = { ...a.patch }
        if (patch.cwd !== undefined && !isDir(patch.cwd)) return { ok: false, error: `資料夾不存在：${patch.cwd}` }
        slot.agent = { ...slot.agent, ...patch }
        if (slot.agent.silentMin === undefined || slot.agent.silentMin === null) delete slot.agent.silentMin
        this.commit()
        return ok
      }
      case 'startSlot': {
        const { tab, slot } = this.slotOf(a.slot)
        const m = this.machines.get(slot.id)!
        if (m.alive && m.status !== 'ended' && !a.force) return { kind: 'running', confirm: this.confirmList(tab, [slot]) }
        const shared = slot.agent ? this.sharing(slot.agent.cwd, slot.id) : []
        if (shared.length && !a.allowShared) return { kind: 'shared', confirm: shared }
        const r = this.start(slot, a.command ?? slot.agent?.command ?? '')
        this.commit()
        return r
      }
      case 'continueSlot': {
        const { slot } = this.slotOf(a.slot)
        if (this.machines.get(slot.id)!.status !== 'stopped') return { ok: false, error: '這一格已經啟動' }
        const shared = slot.agent ? this.sharing(slot.agent.cwd, slot.id) : []
        if (shared.length && !a.allowShared) return { kind: 'shared', confirm: shared }
        const r = this.start(slot, continueCommand(slot.agent?.command ?? ''))
        this.commit()
        return r
      }
      case 'continueAll': {
        const failed: string[] = []
        if (!a.allowShared) {
          const all = c.tabs.flatMap((t) => t.slots.filter((s) => s.agent && (this.running(s.id) || this.machines.get(s.id)!.status === 'stopped'))
            .map((s) => ({ key: folderKey(s.agent!.cwd), name: `${t.name}／${this.label(s, t)}`, status: baseName(s.agent!.cwd) })))
          const dup = all.filter((x) => all.filter((y) => y.key === x.key).length > 1)
          if (dup.length) return { kind: 'shared', confirm: dup.map(({ name, status }) => ({ name, status })) }
        }
        for (const t of c.tabs) for (const s of t.slots) {
          if (this.machines.get(s.id)!.status !== 'stopped') continue
          const r = this.start(s, continueCommand(s.agent?.command ?? ''))
          if ('error' in r) failed.push(`${t.name}／${this.label(s, t)}：${r.error}`)
        }
        this.commit()
        return failed.length ? { ok: false, error: failed.join('\n') } : ok
      }
      case 'loginSlot': {
        const { slot } = this.slotOf(a.slot)
        const r = this.start(slot, 'claude auth login; claude')
        this.commit()
        return r
      }
      case 'startLogin': {
        const r = this.start({ id: LOGIN_ID, agent: { cwd: process.env.USERPROFILE ?? 'C:\\' } }, 'claude auth login; exit')
        this.d.changed()
        return r
      }
      case 'stopLogin': this.stopExtra(LOGIN_ID); return ok
      case 'openAgent': return this.inNewTab((slot) => this.run({ type: 'createAgent', slot, agent: a.agent, newTask: a.newTask, allowShared: a.allowShared }))
      case 'openRecent': {
        if (!isDir(a.cwd)) return { ok: false, error: `資料夾不存在：${a.cwd}` }
        const s = c.settings, key = folderKey(a.cwd)
        const fallback = composeCommand(isClaudeCommand(s.defaultCommand) ? s.defaultCommand : 'claude', s.model, s.permission)
        // 這個資料夾已有停著的格子就用那一格，保留備註、顏色與指令
        for (const t of c.tabs) for (const slot of t.slots) {
          if (!slot.agent || this.running(slot.id) || folderKey(slot.agent.cwd) !== key) continue
          const base = isClaudeCommand(slot.agent.command) ? slot.agent.command : fallback
          const r = await this.run({ type: 'startSlot', slot: slot.id, command: a.resume ? continueCommand(base) : base, allowShared: a.allowShared })
          if ('ok' in r && r.ok) { c.activeTab = t.id; this.commit() }
          return r
        }
        const agent: AgentConfig = { note: a.note, color: 0, cwd: a.cwd, command: fallback, email: true }
        const put = async (slot: string): Promise<ActionResult> => {
          const r = await this.run({ type: 'createAgent', slot, agent: { ...agent, command: a.resume ? continueCommand(fallback) : fallback }, allowShared: a.allowShared })
          // 之後按「重新啟動」時用一般指令，不要每次都接續舊對話
          if ('ok' in r && r.ok) { this.slotOf(slot).slot.agent!.command = fallback; this.commit() }
          return r
        }
        const free = c.tabs.find((t) => t.id === c.activeTab)?.slots.find((x) => !x.agent)
        return free ? put(free.id) : this.inNewTab(put)
      }
      case 'closeSlot': {
        const { tab, slot } = this.slotOf(a.slot)
        const m = this.machines.get(slot.id)!
        if (m.alive && m.status !== 'ended' && !a.force) return { kind: 'running', confirm: this.confirmList(tab, [slot]) }
        this.kill(slot.id)
        slot.agent = null
        const next = newMachine('empty')
        next.generation = m.generation
        next.attentionSeq = m.attentionSeq + 1
        this.machines.set(slot.id, next)
        this.commit()
        return ok
      }
      case 'setWorkRoot': {
        const p = a.path.trim()
        if (!/^([a-z]:[\\/]|\\\\)/i.test(p)) return { ok: false, error: '請輸入完整路徑，例如 C:\\projects' }
        ensureRoot(p)
        c.settings = { ...c.settings, workRoot: p }
        this.commit()
        return ok
      }
      case 'saveSettings': {
        const s: Settings = { ...c.settings, ...a.patch, smtp: { ...c.settings.smtp, ...a.patch.smtp }, pet: { ...c.settings.pet, ...a.patch.pet } }
        s.defaultSlots = clampCount(s.defaultSlots)
        s.minTurnSec = Math.max(0, Number(s.minTurnSec) || 0)
        s.decisionSec = Math.max(0, Number(s.decisionSec) || 0)
        s.silentMin = Math.max(0, Number(s.silentMin) || 0)
        if (JSON.stringify(s.smtp) !== JSON.stringify(c.settings.smtp)) s.mailOkAt = 0
        s.look = { ...c.settings.look, ...a.patch.look }
        s.look.fontSize = Math.min(24, Math.max(10, Math.round(s.look.fontSize) || 13))
        s.look.border = Math.min(6, Math.max(1, Math.round(s.look.border) || 1))
        s.usageWarn = [...s.usageWarn].map((n) => Math.min(99, Math.max(1, Number(n) || 80))).sort((x, y) => x - y) as [number, number]
        s.resource = cleanLimits({ ...c.settings.resource, ...a.patch.resource })
        c.settings = s
        this.commit()
        return ok
      }
      case 'setSmtpPassword': c.smtpPasswordEnc = a.password ? this.d.encrypt(a.password) : ''; c.settings = { ...c.settings, mailOkAt: 0 }; this.commit(); return ok
      case 'sendTestMail': await this.d.testMail(); this.mailOk(); return ok
      case 'startHelper': {
        const root = c.settings.workRoot
        if (!root || !isDir(root)) return { ok: false, error: '請先在首頁的「開始使用」選擇工作根目錄' }
        // 工作根目錄以外、但已登記在 PawDeck 的專案資料夾也要查得到
        const base = folderKey(root)
        const extra = new Map(c.tabs.flatMap((t) => t.slots).flatMap((s) => (s.agent && isDir(s.agent.cwd) ? [[folderKey(s.agent.cwd), s.agent.cwd] as const] : []))
          .filter(([k]) => k !== base && !k.startsWith(`${base}\\`)))
        const r = this.start({ id: HELPER_ID, agent: { cwd: root } }, this.d.helperCommand(root, [...extra.values()]))
        this.d.changed()
        return r
      }
      case 'stopHelper': this.stopExtra(HELPER_ID); return ok
      case 'installHooks': case 'removeHooks':
        if (a.type === 'installHooks') this.d.hooks.install()
        else this.d.hooks.remove()
        this.hooksState = this.d.hooks.status()
        c.settings = { ...c.settings, hooksWanted: this.hooksState.installed }
        this.commit()
        return ok
      case 'dismissRecovery': this.recovery = null; this.d.changed(); return ok
      case 'refreshAuth': await this.refreshAuth(); return ok
      case 'dismissError': this.errors = this.errors.filter((e) => e.id !== a.id); this.d.changed(); return ok
    }
  }
}
