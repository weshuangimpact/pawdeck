import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { parseProbe, type Probe } from './resources'

/** 常駐的行程清單小程式。主程式結束時 stdin 關閉，它會自己離開 */
export class SysProbe {
  private child: ChildProcessWithoutNullStreams | null = null
  private wait: ((p: Probe | null) => void) | null = null
  private buf: Buffer[] = []
  private retryAt = 0
  private closed = false
  constructor(private exe: string, private log: (t: string) => void) {}

  read(): Promise<Probe | null> {
    const c = this.open()
    if (!c || this.wait) return Promise.resolve(null)
    return new Promise((resolve) => {
      const late = setTimeout(() => this.done(null), 4000)
      this.wait = (p) => { clearTimeout(late); resolve(p) }
      c.stdin.write('\n')
    })
  }

  close(): void { this.closed = true; this.child?.stdin.end(); this.child = null; this.done(null) }

  private done(p: Probe | null): void { const w = this.wait; this.wait = null; w?.(p) }

  private open(): ChildProcessWithoutNullStreams | null {
    if (this.child || this.closed || Date.now() < this.retryAt) return this.child
    const c = spawn(this.exe, [], { windowsHide: true, stdio: 'pipe' })
    const gone = (why: string): void => {
      if (this.child !== c) return
      this.child = null
      this.retryAt = Date.now() + 60_000
      this.log(`行程清單小程式停止（${why}），一分鐘後再試`)
      this.done(null)
    }
    c.on('error', (e) => gone(e.message))
    c.on('exit', (code) => gone(`代碼 ${code}`))
    c.stdin.on('error', () => {})
    c.stdout.on('data', (d: Buffer) => {
      this.buf.push(d)
      if (d[d.length - 1] !== 10) return
      const line = Buffer.concat(this.buf).toString('utf8')
      this.buf = []
      this.done(parseProbe(line))
    })
    this.buf = []
    return (this.child = c)
  }
}
