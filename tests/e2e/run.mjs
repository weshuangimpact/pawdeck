// 平行執行各套實測；pet 與 resources 有效能量測，最後單獨跑以免互相影響
import { spawn } from 'node:child_process'
const run = (n) => new Promise((r) => { const c = spawn(process.execPath, [`tests/e2e/${n}.mjs`]); let o = ''; c.stdout.on('data', (d) => (o += d)); c.stderr.on('data', (d) => (o += d)); c.on('close', (code) => { console.log(`\n===== ${n} =====\n${o}`); r(code) }) })
const solo = ['pet', 'resources'], pick = process.argv.slice(2), all = pick.length ? pick : ['ui', 'home', 'heart', 'claude', 'helper', 'settings', 'custompet', ...solo]
// PAWDECK_SLOW：電腦忙碌時改成一套一套跑
const codes = [], rest = all.filter((n) => !solo.includes(n)); if (process.env.PAWDECK_SLOW) for (const n of rest) codes.push(await run(n)); else codes.push(...await Promise.all(rest.map(run))); for (const n of solo) if (all.includes(n)) codes.push(await run(n))
process.exit(codes.some(Boolean) ? 1 : 0)
