import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { timingSafeEqual } from 'node:crypto'
import type { HookPayload } from './stateMachine'

const MAX_BODY = 32 * 1024 * 1024

export class HookServer {
  private server: Server | null = null
  port = 0

  constructor(
    private token: string,
    private onEvent: (slot: string, payload: HookPayload, at: number, meta: { seq: number; run: string }) => void,
    private onError: (msg: string) => void,
    private onStatusLine: (json: unknown) => void = () => {}
  ) {}

  start(): Promise<number> {
    const server = createServer((req, res) => {
      const done = (code: number): void => { res.writeHead(code).end() }
      // 瀏覽器一定會帶 Origin，relay 不會（做法參考 ittop，MIT）
      if (req.method !== 'POST' || (req.url !== '/hook' && req.url !== '/statusline') || req.headers.origin) return done(403)
      const given = Buffer.from(String(req.headers['x-pawdeck-token'] ?? ''))
      const want = Buffer.from(this.token)
      if (given.length !== want.length || !timingSafeEqual(given, want)) return done(401)
      const chunks: Buffer[] = []
      let size = 0
      req.on('data', (c: Buffer) => {
        size += c.length
        if (size > MAX_BODY) req.destroy()
        else chunks.push(c)
      })
      req.on('error', () => {})
      req.on('end', () => {
        try {
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '')) as HookPayload
          if (req.url === '/statusline') { done(204); this.onStatusLine(payload); return }
          const sent = Number(req.headers['x-pawdeck-time'])
          const now = Date.now()
          const at = Number.isFinite(sent) && sent > 0 && sent <= now ? sent : now
          done(204)
          this.onEvent(String(req.headers['x-pawdeck-slot'] ?? ''), payload, at, { seq: Number(req.headers['x-pawdeck-seq']) || 0, run: String(req.headers['x-pawdeck-run'] ?? '') })
        } catch (e) {
          if (!res.headersSent) done(400)
          this.onError(`hook 內容無法處理：${(e as Error).message}`)
        }
      })
    })
    this.server = server
    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.on('error', (e) => this.onError(`hook 伺服器錯誤：${e.message}`))
        this.port = (server.address() as AddressInfo).port
        resolve(this.port)
      })
    })
  }

  stop(): void { this.server?.close(); this.server = null }
}
