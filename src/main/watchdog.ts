// 看門狗：獨立的背景程序，主程式心跳停止時寄信。
// SMTP 設定與密碼由主程式經 stdin 傳入，只留在記憶體，不寫檔、不放在命令列或環境變數。
import { createInterface } from 'node:readline'
import type { Settings, SmtpConfig } from '../shared/types'
import { LOST_SUBJECT, lostBody, readBeat, Silence, writeJson } from './heartbeat'
import { inQuiet } from './mailGate'

export interface WatchConfig { smtp: SmtpConfig; password: string; enabled: boolean; quiet: Settings['quiet'] }

const [beatFile, resultFile, run, limitArg] = process.argv.slice(2)
const limit = Number(limitArg) || 60_000, step = Math.max(200, Math.min(5000, limit / 12))
let config: WatchConfig | null = null
let done = false, busy = false, tries = 0
const silence = new Silence(limit, step, Date.now())

createInterface({ input: process.stdin }).on('line', (l) => {
  try { config = JSON.parse(l) as WatchConfig } catch { /* 略過不完整的內容 */ }
}).on('error', () => {})
process.stdin.on('error', () => {})

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

setInterval(() => {
  const b = readBeat(beatFile)
  // 正常結束，或新的 PawDeck 已經接手（由它補發）
  if (b && (b.end || b.run !== run)) process.exit(0)
  const stopped = silence.tick(b ? String(b.at) : '', Date.now())
  if (!stopped) { done = false; tries = 0; return }
  if (!b || busy) return
  const running = alive(b.pid)
  if (done || !config?.enabled || tries >= 5) { if (!running) process.exit(0); return }
  if (inQuiet(config.quiet, new Date())) return // 勿擾時段結束後再寄
  busy = true
  tries++
  writeJson(resultFile, { run, mailed: true })
  const c = config
  import('./mail').then(({ buildNote, sendMail }) => sendMail(c.smtp, c.password, buildNote(LOST_SUBJECT,
    lostBody(b, running ? 'PawDeck 主程式沒有回應（程序還在，但心跳已停止）。' : 'PawDeck 主程式異常中止，格子裡的 agent 也跟著停止了。'))))
    .then(() => { done = true }, () => writeJson(resultFile, { run, mailed: false }))
    .finally(() => { setTimeout(() => { busy = false }, done ? 0 : Math.min(30_000, limit)) })
}, step)
