import * as pty from 'node-pty'
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'

/** 未確認輸出超過 HIGH 就暫停讀取，低於 LOW 再繼續，避免大量輸出塞爆畫面端 */
const HIGH = 2_000_000
const LOW = 400_000
/** 畫面程序重新載入時用來重播的原始輸出 */
const REPLAY = 2_000_000

interface Session {
  proc: pty.IPty
  chunks: string[]
  timer: NodeJS.Timeout | null
  unacked: number
  paused: boolean
  replay: string[]
  replaySize: number
  seq: number
  attached: boolean
  resizedAt: number
}

export function findShell(env = process.env): string {
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (dir && existsSync(join(dir, 'pwsh.exe'))) return join(dir, 'pwsh.exe')
  }
  return 'powershell.exe'
}

/** 從另一個 Claude Code 或終端機啟動 PawDeck 時，不把對方的 session 標記帶進格子 */
export function cleanEnv(src: NodeJS.ProcessEnv): Record<string, string> {
  const drop = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|AI_AGENT|CLAUDE_CODE_(CHILD_.*|SESSION_.*|MESSAGING_.*|ENTRYPOINT|EXECPATH|STARTER_.*|SSE_PORT)|WT_SESSION|WT_PROFILE_ID|TERM_PROGRAM.*|ELECTRON_RUN_AS_NODE|PAWDECK_.*)$/
  return Object.fromEntries(Object.entries(src).filter((e): e is [string, string] => e[1] !== undefined && !drop.test(e[0])))
}

export class PtyManager {
  private sessions = new Map<string, Session>()
  private shell = findShell()

  constructor(
    private onData: (id: string, data: string, seq: number) => void,
    private onExit: (id: string, code: number) => void,
    private onResized: (id: string, cols: number, rows: number) => void,
    private onActivity: (id: string) => void = () => {}
  ) {}

  pid(id: string): number { return this.sessions.get(id)?.proc.pid ?? 0 }

  has(id: string): boolean { return this.sessions.has(id) }

  start(id: string, o: { cwd: string; command: string; cols: number; rows: number; env: Record<string, string> }): void {
    this.kill(id)
    const proc = pty.spawn(this.shell, ['-NoLogo'], {
      name: 'xterm-256color', cols: o.cols, rows: o.rows, cwd: o.cwd,
      env: { ...cleanEnv(process.env), COLORTERM: 'truecolor', ...o.env }
    })
    const s: Session = { proc, chunks: [], timer: null, unacked: 0, paused: false, replay: [], replaySize: 0, seq: 0, attached: false, resizedAt: 0 }
    this.sessions.set(id, s)

    let sent = !o.command.trim()
    const sendCommand = (): void => {
      if (sent || this.sessions.get(id) !== s) return
      sent = true
      proc.write(`${o.command.trim()}\r`)
    }
    const fallback = setTimeout(sendCommand, 4000)

    proc.onData((data) => {
      if (this.sessions.get(id) !== s) return
      // 看到提示字元再送指令，畫面才不會重複出現指令文字
      if (!sent && /PS [^\r\n]*>/.test(data)) sendCommand()
      // 改尺寸造成的重畫不算 agent 有動靜
      if (Date.now() - s.resizedAt > 1000) this.onActivity(id)
      s.chunks.push(data)
      s.timer ??= setTimeout(() => this.flush(id, s), 8)
    })
    proc.onExit(({ exitCode }) => {
      clearTimeout(fallback)
      if (this.sessions.get(id) !== s) return
      this.flush(id, s)
      this.sessions.delete(id)
      this.onExit(id, exitCode)
    })
  }

  private flush(id: string, s: Session): void {
    if (s.timer) clearTimeout(s.timer)
    s.timer = null
    if (!s.chunks.length) return
    const data = s.chunks.join('')
    s.chunks = []
    s.replay.push(data)
    s.replaySize += data.length
    while (s.replaySize > REPLAY && s.replay.length > 1) s.replaySize -= s.replay.shift()!.length
    s.unacked += data.length
    if (!s.paused && s.unacked > HIGH) { s.paused = true; s.proc.pause() }
    this.onData(id, data, ++s.seq)
  }

  ack(id: string, n: number): void {
    const s = this.sessions.get(id)
    if (!s) return
    s.unacked = Math.max(0, s.unacked - n)
    if (s.paused && s.unacked < LOW) { s.paused = false; s.proc.resume() }
  }

  /** 畫面端掛上終端機時取得先前輸出，並重算流量控制 */
  attach(id: string): { data: string; seq: number; fresh: boolean } {
    const s = this.sessions.get(id)
    if (!s) return { data: '', seq: 0, fresh: false }
    this.flush(id, s)
    this.ack(id, s.unacked)
    const fresh = !s.attached
    s.attached = true
    return { data: s.replay.join(''), seq: s.seq, fresh }
  }

  /** 這一格最近的原始輸出 */
  recent(id: string): string { const s = this.sessions.get(id); return s ? [...s.replay.slice(-50), ...s.chunks].join('').slice(-20_000) : '' }

  write(id: string, data: string): void { this.sessions.get(id)?.proc.write(data) }

  resize(id: string, cols: number, rows: number): void {
    const s = this.sessions.get(id)
    if (!s) return
    // 舊尺寸的輸出先送完，畫面端再依同一順序改尺寸，否則游標位置對不上會蓋掉一行
    this.flush(id, s)
    s.resizedAt = Date.now()
    try { s.proc.resize(cols, rows) } catch { /* 正在結束 */ }
    this.onResized(id, cols, rows)
  }

  kill(id: string): void {
    const s = this.sessions.get(id)
    if (!s) return
    this.sessions.delete(id)
    if (s.timer) clearTimeout(s.timer)
    try { s.proc.kill() } catch { /* 已結束 */ }
  }

  killAll(): void { for (const id of [...this.sessions.keys()]) this.kill(id) }
}
