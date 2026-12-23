import { spawn, type ChildProcess } from 'node:child_process'
import type { WatchConfig } from './watchdog'

/** 啟動並餵設定給看門狗。用 detached 讓它在主程式被強制結束後仍活著 */
export class Watchdog {
  private child: ChildProcess | null = null
  private get: (() => WatchConfig) | null = null
  private sent = ''
  private stopped = false

  start(script: string, args: string[], get: () => WatchConfig): void {
    this.get = get
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PAWDECK_')))
    const c = spawn(process.execPath, [script, ...args], { detached: true, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'], env: { ...env, ELECTRON_RUN_AS_NODE: '1' } })
    this.child = c
    this.sent = ''
    c.on('error', () => {})
    c.stdin!.on('error', () => {})
    c.on('exit', () => { if (this.child === c) this.child = null; if (!this.stopped) setTimeout(() => { if (!this.stopped) this.start(script, args, get) }, 30_000).unref() })
    c.unref()
    this.config()
  }
  config(): void {
    if (!this.child?.stdin?.writable || !this.get) return
    let line = ''
    try { line = JSON.stringify(this.get()) } catch { return /* 密碼無法解密 */ }
    if (line !== this.sent) { this.sent = line; this.child.stdin.write(`${line}\n`) }
  }
  /** 正常結束：心跳檔已標記，直接結束自己啟動的看門狗 */
  stop(): void { this.stopped = true; this.child?.kill(); this.child = null }
}
