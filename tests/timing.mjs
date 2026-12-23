// 量測 status line 小程式的執行時間（要在電腦沒有其他重負載時單獨跑）
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
mkdirSync('test-results', { recursive: true })
import { createServer } from 'node:http'
const srv = createServer((q, r) => { q.resume(); r.writeHead(204).end() }); await new Promise((r) => srv.listen(0, '127.0.0.1', r))
const body = JSON.stringify({ model: { display_name: 'x' }, rate_limits: { five_hour: { used_percentage: 62, resets_at: 9999999999 } } }), ms = []
for (let i = 0; i < 25; i++) ms.push(await new Promise((r) => { const t = performance.now(), c = spawn('resources/pawdeck-status.exe', [], { env: { ...process.env, PAWDECK_SLOT: 's', PAWDECK_PORT: String(srv.address().port), PAWDECK_TOKEN: 't' }, stdio: ['pipe', 'ignore', 'ignore'] }); c.on('close', () => r(performance.now() - t)); c.stdin.end(body) }))
srv.close(); ms.sort((a, b) => a - b); const out = { 中位數ms: Math.round(ms[12]), 最慢ms: Math.round(ms[24]), 次數: 25 }
writeFileSync('test-results/statusline_timing.json', JSON.stringify(out)); console.log('status line 執行時間', JSON.stringify(out)); if (ms[12] >= 150) { console.log('✘ 超過 150 ms'); process.exit(1) }
