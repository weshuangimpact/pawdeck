// 從改名前的 AgentDeck 升級：用真正的舊版程式建立資料，再由 PawDeck 搬移。
// 需要 release/ 裡的舊版安裝檔（公開 repo 沒有附上，沒有就略過）。只解壓縮，不安裝；全部在暫存資料夾
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { join, launch, mkdirSync, readdirSync, readFileSync, readJson, sandbox, sleep, suite, until, writeFileSync } from './lib.mjs'
const from = process.env.PAWDECK_FROM ?? '1.0.2', setup = resolve(`release/AgentDeck-Setup-${from}.exe`)
if (!existsSync(setup)) { console.log(`略過：找不到 ${setup}`); process.exit(0) }
const run = promisify(execFile), t = suite('升級'), old = sandbox(), z = resolve('node_modules/electron-winstaller/vendor/7z-x64.exe'), w = (n) => join(old.dir, n)
await run(z, ['x', '-y', `-o${w('x')}`, setup], { maxBuffer: 1e8 }); await run(z, ['x', '-y', `-o${w('app')}`, join(w('x'), '$PLUGINSDIR', 'app-64.7z')], { maxBuffer: 1e8 })
old.exe = join(w('app'), 'AgentDeck.exe'); const oldEnv = { AGENTDECK_TEST: '1', AGENTDECK_USER_DATA: old.data, AGENTDECK_CLAUDE_SETTINGS: old.settings }
const original = '{\n  "theme": "dark"\n}\n'; writeFileSync(old.settings, original)

let d = await launch(old, oldEnv); t.ok((await d.app.evaluate(({ app }) => [app.getName(), app.getVersion()].join())) === `AgentDeck,${from}`, `執行真正的 AgentDeck ${from}`)
await d.act({ type: 'setWorkRoot', path: old.root }); await d.act({ type: 'installHooks' })
await d.act({ type: 'saveSettings', patch: { defaultSlots: 6, silentMin: 25, look: { theme: 'light', font: 'Consolas', fontSize: 16, border: 3, contrast: true }, smtp: { host: '127.0.0.1', port: 2525, secure: false, user: 'me', from: 'a@example.com', to: 'b@example.com' }, quick: [{ id: 'q', name: '測試', text: '你好', enter: false }] } })
await d.act({ type: 'setSmtpPassword', password: 'fake-pw-123' }); while ((await d.snap()).tabs.length < 2) await d.act({ type: 'addTab' }); let s = await d.snap()
await d.act({ type: 'renameTab', tab: s.tabs[1].id, name: '設計' }); await d.act({ type: 'setTabCols', tab: s.tabs[1].id, cols: 3 })
for (const [i, n] of [[1, '示範甲'], [4, '示範乙']]) { mkdirSync(join(old.root, n)); await d.act({ type: 'createAgent', slot: s.tabs[1].slots[i].id, agent: { ...d.agent(join(old.root, n), n), color: i, silentMin: 9 } }) }
const pet = await d.page.evaluate(() => window.deck.generatePet({ what: '！？＃', name: '小怪', image: null })); await d.page.evaluate((i) => window.deck.applyPet(i), pet.draft.pet.id)
await until('PS', async () => (await d.text(s.tabs[1].slots[4].id)).includes('PS ')); await d.type(s.tabs[1].slots[4].id, 'exit 3\r'); await until('通知', async () => (await d.page.evaluate(() => window.deck.notices())).some((n) => n.type === 'crash'), 20000)
mkdirSync(join(old.data, 'activity'), { recursive: true }); writeFileSync(join(old.data, 'activity', '2026-12.md'), `<!-- agentdeck:begin -->\n## 2026-12-01 10:20:30｜設計／示範甲\n\n- 資料夾：${join(old.root, '示範甲')}\n- 耗時：1 分\n- agent 最後訊息：\n\n舊紀錄完成了\n<!-- agentdeck:end -->\n\n`)
const before = await d.snap(), notes = await d.page.evaluate(() => window.deck.notices())

// PawDeck 用自己的資料夾；舊版還開著時不搬移
const box = { ...sandbox(), settings: old.settings }, env = { PAWDECK_LEGACY_DATA: old.data }; const start = () => launch(box, env)
const code = await new Promise((r) => { const c = execFile(resolve(process.env.PAWDECK_EXE ?? 'release/win-unpacked/PawDeck.exe'), [], { env: { ...process.env, PAWDECK_TEST: '1', PAWDECK_USER_DATA: box.data, PAWDECK_CLAUDE_SETTINGS: box.settings, ...env } }); c.on('close', r) })
t.ok(code === 3 && !existsSync(join(box.data, 'config.json')) && !readFileSync(box.settings, 'utf8').includes('PAWDECK'), '舊版還在執行：不搬移、不動 settings.json'); await d.quit(); await sleep(1500)
const frozen = readFileSync(join(old.data, 'config.json')), claudeBefore = readFileSync(box.settings)

d = await start(); s = await d.snap()
t.ok((await d.app.evaluate(({ app }) => app.getName())) === 'PawDeck' && JSON.stringify(s.tabs) === JSON.stringify(before.tabs) && s.activeTab === before.activeTab, '分頁名稱、順序、格數、欄數與每格配置完全相同', s.tabs.map((x) => `${x.name}（${x.slots.length} 格）`).join('、'))
const diff = Object.keys(before.settings).filter((k) => JSON.stringify(before.settings[k]) !== JSON.stringify(s.settings[k])); t.ok(!diff.length, '所有設定保留', diff.join())
const pw = await d.app.evaluate(({ safeStorage }, enc) => { try { return safeStorage.decryptString(Buffer.from(enc, 'base64')) } catch (e) { return `失敗：${e.message}` } }, readJson(join(box.data, 'config.json')).smtpPasswordEnc); t.ok(pw === 'fake-pw-123' && s.hasSmtpPassword, 'SMTP 密碼搬移後仍可解密')
const after = await d.page.evaluate(() => window.deck.notices()); t.ok(notes.length > 0 && notes.every((n) => after.some((m) => m.id === n.id && m.text === n.text)) && after.some((n) => n.type === 'done' && /已從 AgentDeck 搬移/.test(n.text)), '通知紀錄保留，並告知已搬移', `${notes.length} 則`)
t.ok(s.settings.pet.current === pet.draft.pet.id && (await d.page.evaluate(() => window.deck.loadPet())).custom?.pet.name === '小怪', '自訂造型保留並套用中'); t.ok((await until('最近', async () => (await d.snap()).recent[0])).text === '舊紀錄完成了', '舊的活動紀錄仍讀得到')
const now = readFileSync(box.settings, 'utf8'); t.ok(s.hooks.installed && !/agentdeck/i.test(now) && readdirSync(old.dir).some((f) => f.includes('.pawdeck-bak-') && readFileSync(join(old.dir, f)).equals(claudeBefore)), 'settings.json 的舊 hook 與 status line 換成 PawDeck 的，並先備份')
t.ok(readFileSync(join(old.data, 'config.json')).equals(frozen) && existsSync(join(old.data, '已搬移到 PawDeck.txt')), '舊資料夾原封不動，只多一個說明檔')
await d.act({ type: 'removeHooks' }); t.ok(readFileSync(box.settings, 'utf8') === original, '移除 hooks 後，settings.json 回到裝 AgentDeck 之前的原始內容'); await d.act({ type: 'installHooks' })
await d.act({ type: 'renameTab', tab: s.tabs[0].id, name: '改過了' }); await d.quit(); await sleep(1000); d = await start(); t.ok((await d.snap()).tabs[0].name === '改過了', '第二次啟動不會再搬一次蓋掉新設定'); await d.quit(); await sleep(1000)

// 加密金鑰不見（例如換了電腦）：密碼搬不過來要明說
const lost = { ...sandbox(), settings: join(old.dir, 'claude2.json') }, st = readJson(join(old.data, 'Local State')); delete st.os_crypt; writeFileSync(join(old.data, 'Local State'), JSON.stringify(st))
d = await launch(lost, env); s = await d.snap(); t.ok(!s.hasSmtpPassword && (await d.page.locator('[data-test=home]').count()) === 1 && /缺少 SMTP 密碼/.test(await d.page.textContent('[data-step=mail]')) && (await d.page.getAttribute('[data-step=mail]', 'data-state')) === 'need', '密碼無法解密：首頁明確要求重新輸入')
t.ok((await d.page.evaluate(() => window.deck.notices())).some((n) => /SMTP 密碼無法搬移/.test(n.text) && n.important), '並有重要通知'); await d.quit(); t.finish()
