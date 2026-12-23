import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, powerSaveBlocker, safeStorage, screen, shell, Tray } from 'electron'
import { randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Action, Notice, NoticeType, Settings } from '../shared/types'
import iconPath from '../../resources/icon.png?asset'
import sysExe from '../../resources/pawdeck-sys.exe?asset&asarUnpack'
import statusExe from '../../resources/pawdeck-status.exe?asset&asarUnpack'
import relaySource from '../../resources/relay.ps1?raw'
import { appendActivity } from './activity'
import { readAuth } from './auth'
import { makeBackup, readBackup, restorePets } from './backup'
import { ConfigStore } from './config'
import { Deck } from './deck'
import { listFolders } from './folders'
import { prepareHelper } from './helper'
import { baseName } from '../shared/layout'
import { gb, memPercent, size, type ResourceSnapshot } from '../shared/resources'
import { LOST_SUBJECT, lostBody, PowerWatch, readBeat, readJsonFile, writeJson, type Beat } from './heartbeat'
import { HookServer } from './hookServer'
import { HooksInstaller } from './hooksInstaller'
import { LEGACY_LOGIN_ITEM, LEGACY_NAME, migrate, type Migration } from './legacy'
import { buildNote, sendMail, type Mail } from './mail'
import { MailGate } from './mailGate'
import { NoticeCenter } from './notices'
import { Notifier } from './notifier'
import { askClaude } from './petModel'
import { PetStore } from './petStore'
import { loadPetPack } from './petPack'
import { PtyManager } from './ptyManager'
import { firstLine, RecentProjects } from './recent'
import { ResourceMonitor, type AlertKind } from './resources'
import type { Effect } from './stateMachine'
import { SysProbe } from './sysProbe'
import { usageBody, usageSubject, usageText, UsageTracker, type UsageEvent, type UsageState } from './usage'
import { Watchdog } from './watchdogHost'
import { finalText } from './transcript'

// 測試用：獨立資料夾、螢幕外且不取得焦點的視窗
const TEST = process.env.PAWDECK_TEST === '1'
const dataDir = process.env.PAWDECK_USER_DATA ?? join(app.getPath('appData'), 'PawDeck')
const claudeSettings = process.env.PAWDECK_CLAUDE_SETTINGS ?? join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'settings.json')
const sampleDir = process.env.PAWDECK_HOOK_SAMPLES
app.setPath('userData', dataDir)
app.setAppUserModelId('app.pawdeck.desktop')
app.commandLine.appendSwitch('max-active-webgl-contexts', '32')

const logDir = join(dataDir, 'logs')
function log(text: string): void {
  try {
    mkdirSync(logDir, { recursive: true })
    const now = new Date()
    appendFileSync(join(logDir, `${now.toISOString().slice(0, 10)}.log`), `${now.toISOString()} ${text}\n`, 'utf8')
  } catch { /* log 失敗不可影響主程式 */ }
}

let win: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
const watchdog = new Watchdog()
let moved: Migration = { state: 'none' }

async function main(): Promise<void> {
  if ((moved.state === 'running' || moved.state === 'failed') && !(await startFresh(moved))) return
  const early: string[] = []
  let deck: Deck | null = null
  const report = (t: string): void => { if (deck) deck.addError(t); else early.push(t) }

  const relayPath = join(dataDir, 'hooks', 'relay.ps1')
  rmSync(join(dataDir, 'hooks', 'seq'), { recursive: true, force: true })
  mkdirSync(join(dataDir, 'hooks', 'seq'), { recursive: true })

  const statusPath = join(dataDir, 'hooks', 'pawdeck-status.exe')
  const installer = new HooksInstaller(claudeSettings, relayPath, statusPath, undefined, { relay: Buffer.from(relaySource, 'utf8'), status: readFileSync(statusExe) })
  try { installer.deploy() } catch (e) { early.push(`hook 腳本無法寫入：${(e as Error).message}`) }

  const token = randomBytes(24).toString('hex')
  const sampled = new Set<string>()
  const server = new HookServer(token, (slot, p, at, meta) => {
    if (sampleDir) {
      const key = [p.hook_event_name, p.notification_type ?? p.source ?? p.reason ?? p.tool_name].filter(Boolean).join('_')
      if (!sampled.has(key)) {
        sampled.add(key)
        writeFileSync(join(sampleDir, `${key}.json`), JSON.stringify(p, null, 2), 'utf8')
      }
    }
    deck?.hook(slot, p, at, meta)
  }, report, (json) => {
    if (sampleDir && (json as { rate_limits?: unknown }).rate_limits) writeFileSync(join(sampleDir, 'statusline.json'), JSON.stringify(json, null, 2), 'utf8')
    const r = tracker.update(json, Date.now())
    if (r.changed) { saveUsage(); changed() }
    r.events.forEach(onUsage)
  })
  let port = 0
  try { port = await server.start() } catch (e) { report(`狀態偵測伺服器無法啟動：${(e as Error).message}`) }

  const store = new ConfigStore(join(dataDir, 'config.json'), report)
  const send = (channel: string, ...args: unknown[]): void => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args) }
  const ptys = new PtyManager((id, data, seq) => send('pty:data', id, data, seq), (id, code) => deck?.ptyExit(id, code), (id, cols, rows) => send('pty:resized', id, cols, rows), (id) => deck?.touch(id))

  const password = (): string => {
    const enc = deck!.config.smtpPasswordEnc
    return enc ? safeStorage.decryptString(Buffer.from(enc, 'base64')) : ''
  }
  const mailNow = async (mail: Mail): Promise<void> => { await sendMail(deck!.config.settings.smtp, password(), mail); deck!.mailOk(); log(`已寄出：${mail.subject}`) }
  const gate = new MailGate(join(dataDir, 'held-mail.json'), () => deck!.config.settings.quiet, mailNow, report)
  const settings = (): Settings => deck!.config.settings

  // 通知中心：所有系統通知都經過這裡
  let alert: { id: string; text: string } | null = null
  const center = new NoticeCenter(join(dataDir, 'notifications.json'), () => { send('notices', center.list()); changed() })
  const notify = (n: Omit<Notice, 'id' | 'at' | 'read'>): void => {
    if (deck && settings().channels[n.type] === 'off') return
    const item = center.add(n)
    if (!item) return
    if (n.important && n.type !== 'decision') { alert = { id: item.id, text: n.source ? `${n.source}：${n.text}` : n.text }; changed() }
    if (deck && settings().desktop && Notification.isSupported() && !TEST) {
      const t = new Notification({ title: n.source || 'PawDeck', body: n.text, silent: true })
      t.on('click', () => { show(); if (n.slot) send('jump', n.tab, n.slot) })
      t.show()
    }
    // 錯誤是否寄信由設定決定；寄信本身的錯誤不再寄信
    if (n.type === 'error' && deck && settings().emailEnabled && settings().channels.error === 'both' && !/寄送失敗|SMTP/.test(n.text)) {
      gate.deliver(buildNote(`【系統錯誤】PawDeck${n.source ? `｜${n.source}` : ''}`, n.text), '系統錯誤').catch((e: Error) => log(`系統錯誤通知信未寄出：${e.message}`))
    }
  }

  // 帳號用量
  const usageFile = join(dataDir, 'usage.json')
  let saved: UsageState | undefined
  try { saved = JSON.parse(readFileSync(usageFile, 'utf8')) as UsageState } catch { /* 尚無資料 */ }
  const tracker = new UsageTracker(saved?.windows && saved.fired ? saved : undefined, () => (deck ? settings().usageWarn : [80, 95]))
  const saveUsage = (): void => { try { writeFileSync(usageFile, JSON.stringify(tracker.dump()), 'utf8') } catch { /* 下次再存 */ } }
  const onUsage = (e: UsageEvent): void => {
    log(usageText(e))
    notify({ type: 'usage', source: '', text: usageText(e), important: e.kind === 'exhausted' || (e.kind === 'warn' && e.percent >= Math.min(95, settings().usageWarn[1])) })
    if (settings().emailEnabled && settings().channels.usage === 'both') gate.deliver(buildNote(usageSubject(e), usageBody(tracker.snapshot(), deck!.busySlots())), '用量警告').catch((err: Error) => report(`Email 寄送失敗：${usageSubject(e)}（${err.message}）`))
  }

  const notifier = new Notifier({
    settings: () => deck!.config.settings,
    slot: (id) => {
      const f = deck!.findSlot(id)
      return f?.slot.agent ? { tab: f.tab.name, agent: f.slot.agent, attentionSeq: deck!.machines.get(id)!.attentionSeq } : null
    },
    send: (mail, label) => gate.deliver(mail, label),
    onError: report,
    gapMs: TEST && process.env.PAWDECK_MAIL_GAP ? Number(process.env.PAWDECK_MAIL_GAP) : undefined
  })

  const activityDir = join(dataDir, 'activity')
  const recent = new RecentProjects()
  const record = async (slot: string, e: Effect): Promise<void> => {
    const f = deck!.findSlot(slot)
    if (e.type !== 'turnEnd' || !f?.slot.agent || !deck!.config.settings.activityLog) return
    const { note, cwd } = f.slot.agent
    const tab = f.tab.name
    const body = (await finalText(e.payload)) || '（這一輪沒有文字訊息）'
    appendActivity(activityDir, { tab, note, cwd, start: e.start, end: e.end, body })
    recent.add({ cwd, note, at: e.end, text: firstLine(body) })
    changed()
  }

  let petName = (): string => '阿財'
  let queued = false
  let blocker: number | null = null
  /** 有格子在工作中（含久無動靜，可能是很久的編譯）就不讓系統睡眠；螢幕照常關閉 */
  const keepAwake = (): void => {
    const want = settings().keepAwake && deck!.config.tabs.some((t) => t.slots.some((s) => ['working', 'silent'].includes(deck!.machines.get(s.id)?.status ?? '')))
    if (want && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension')
    else if (!want && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null }
  }
  const changed = (): void => {
    if (queued) return
    queued = true
    setImmediate(() => { queued = false; keepAwake(); send('snapshot', deck!.snapshot()) })
  }
  const config = store.load()
  let needPassword = false
  if (moved.state === 'done') {
    log(`已從 ${LEGACY_NAME} 搬移 ${moved.files} 個檔案`)
    try {
      if (installer.hasLegacy()) { installer.install(); config.settings.hooksWanted = true }
    } catch (e) { early.push(`舊版的 hooks 無法換成 PawDeck 的，請到首頁重新安裝：${(e as Error).message}`) }
    if (config.smtpPasswordEnc) {
      try { safeStorage.decryptString(Buffer.from(config.smtpPasswordEnc, 'base64')) } catch { config.smtpPasswordEnc = ''; config.settings.mailOkAt = 0; needPassword = true }
    }
    store.save(config)
    if (app.isPackaged && !TEST && config.settings.autostart) {
      app.setLoginItemSettings({ openAtLogin: false, name: LEGACY_LOGIN_ITEM })
      app.setLoginItemSettings({ openAtLogin: true })
    }
  }
  const beatFile = join(dataDir, 'heartbeat.json'), watchFile = join(dataDir, 'watchdog.json')
  const previous = readBeat(beatFile), told = readJsonFile<{ run: string; mailed: boolean }>(watchFile)
  deck = new Deck(config, {
    save: (c) => { store.save(c); watchdog.config() }, changed, pty: ptys,
    slotEnv: (id, run) => ({ PAWDECK_SLOT: id, PAWDECK_RUN: run, PAWDECK_PORT: String(port), PAWDECK_TOKEN: token }),
    hooks: installer,
    warn: (slot, type, start, text, valid) => notifier.warn(slot, type, start, text, valid),
    wireMs: TEST && process.env.PAWDECK_WIRE_MS ? Number(process.env.PAWDECK_WIRE_MS) : undefined,
    effect: (slot, e) => {
      const f = deck!.findSlot(slot), p = e.payload
      if (f?.slot.agent) {
        const source = `${f.tab.name}／${f.slot.agent.note || baseName(f.slot.agent.cwd)}`
        const type: NoticeType = e.type === 'turnEnd' ? 'done' : 'decision'
        const first = (p.last_assistant_message ?? '').split('\n').map((l) => l.replace(/^[#>*\-\s|`]+/, '').trim()).find(Boolean) ?? ''
        const text = e.type === 'turnEnd' ? first.slice(0, 120) || '這一輪結束了' : p.hook_event_name === 'StopFailure' ? `因錯誤停下：${p.last_assistant_message ?? p.error ?? '不明'}` : p.notification_type === 'permission_prompt' ? `等待授權：${p.message ?? ''}` : p.message ?? '需要你輸入'
        notify({ type, source, tab: f.tab.id, slot, text, important: e.type === 'attention' })
      }
      if (p.error === 'rate_limit') { const evs = tracker.limited(Date.now()); if (evs.length) saveUsage(); evs.forEach(onUsage) }
      if (p.error === 'authentication_failed') void deck!.refreshAuth()
      record(slot, e).catch((err: Error) => report(`活動紀錄無法寫入：${err.message}`))
      notifier.handle(slot, e).catch((err: Error) => report(`通知處理失敗：${err.message}`))
    },
    helperCommand: (root, extraDirs) => prepareHelper({ dir: join(dataDir, 'helper'), activity: activityDir, root, extraDirs, mcpScript: join(__dirname, 'helperMcp.js'), exe: process.execPath, name: petName() }),
    readAuth,
    encrypt: (s) => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows 加密功能無法使用，密碼未儲存')
      return safeStorage.encryptString(s).toString('base64')
    },
    testMail: async () => {
      try {
        await sendMail(deck!.config.settings.smtp, password(), { subject: '【測試】PawDeck 測試信', text: 'PawDeck 的 Email 通知設定正確。', html: '<p>PawDeck 的 Email 通知設定正確。</p>' })
      } catch (e) {
        report(`測試信寄送失敗：${(e as Error).message}`)
        throw e
      }
    },
    log, notify,
    extra: () => ({ awake: blocker !== null && powerSaveBlocker.isStarted(blocker), usage: tracker.snapshot(), unread: center.unread(), alert, recent: recent.list(), paths: { data: dataDir, config: join(dataDir, 'config.json'), logs: logDir } })
  })
  early.forEach(report)
  if (moved.state === 'done') notify({ type: needPassword ? 'error' : 'done', source: '', text: needPassword ? `已從 ${LEGACY_NAME} 搬移設定，但 SMTP 密碼無法搬移，請到「設定 → Email 通知」重新輸入` : `已從 ${LEGACY_NAME} 搬移設定、分頁與紀錄。確認沒問題後可以解除安裝 ${LEGACY_NAME}`, important: true })
  void recent.load(activityDir).then(() => changed())

  // 主程式心跳與看門狗
  const lostMs = TEST && process.env.PAWDECK_LOST_MS ? Number(process.env.PAWDECK_LOST_MS) : 60_000
  const run = randomBytes(8).toString('hex')
  const beatNow = (end: Beat['end'] = ''): void => writeJson(beatFile, { run, pid: process.pid, at: Date.now(), end, slots: deck!.summary() } satisfies Beat)
  if (previous && previous.end !== 'quit') {
    const shut = previous.end === 'shutdown', n = previous.slots.length
    deck.setRecovery(shut ? '上次因電腦關機或登出而中斷' : '上次異常中止', previous.at, previous.slots.map((s) => s.id))
    if (!shut || n) notify({ type: 'lost', source: '', text: `${shut ? '上次電腦關機或登出' : '上次異常中止'}，當時有 ${n} 格在執行`, important: true })
    // 看門狗沒寄成（例如斷電）就由這裡補寄
    if (!shut && !(told?.run === previous.run && told.mailed) && settings().emailEnabled && settings().channels.lost === 'both') {
      gate.deliver(buildNote(LOST_SUBJECT, lostBody(previous, '上次 PawDeck 異常中止（可能是程式當掉、斷電或強制關機），這封信在重新開啟後補發。')), 'PawDeck 異常中止').catch((e: Error) => report(`Email 寄送失敗：${LOST_SUBJECT}（${e.message}）`))
    }
  }
  beatNow()
  watchdog.start(join(__dirname, 'watchdog.js'), [beatFile, watchFile, run, String(lostMs)], () => ({ smtp: settings().smtp, password: password(), quiet: settings().quiet, enabled: settings().emailEnabled && settings().channels.lost === 'both' }))
  const heart = setInterval(beatNow, Math.min(15_000, lostMs / 4))

  // 休眠與喚醒
  const power = new PowerWatch(Date.now(), (ms) => { log(`喚醒，休眠約 ${Math.round(ms / 1000)} 秒`); beatNow(); deck!.slept(ms) })
  powerMonitor.on('suspend', () => { beatNow(); power.suspend(Date.now()) })
  powerMonitor.on('resume', () => power.resume(Date.now()))
  const pulse = setInterval(() => { power.tick(Date.now()); if (!power.sleeping) deck!.tick() }, TEST ? 500 : 5000)
  const d = deck

  // 硬體資源：只取樣、顯示與提醒
  const probe = new SysProbe(sysExe, log)
  const resourceAlert = (kind: AlertKind, r: ResourceSnapshot): void => {
    const by = kind === 'cpu' ? 'cpu' : 'mem'
    const best = kind === 'disk' ? undefined : Object.entries(r.slots).filter(([id]) => d.where(id)).sort((x, y) => y[1][by] - x[1][by])[0]
    const at = best ? d.where(best[0]) : null
    const who = at && best ? `最耗資源的是「${at.source}」（CPU ${Math.round(best[1].cpu)}%｜${size(best[1].mem)}）。` : '沒有格子在執行，負擔來自 PawDeck 以外的程式。'
    const mem = `${gb(r.memUsed)} / ${gb(r.memTotal)} GB（${Math.round(memPercent(r))}%）`
    const idle = d.idleSlots().filter((id) => (r.slots[id]?.cpu ?? 0) < 1).sort((x, y) => (r.slots[y]?.mem ?? 0) - (r.slots[x]?.mem ?? 0)).map((id) => `${d.where(id)!.source}${r.slots[id] ? `（${size(r.slots[id].mem)}）` : ''}`)
    const text = kind === 'cpu' ? `CPU 已持續 2 分鐘在 ${settings().resource.cpu}% 以上。${who}`
      : kind === 'mem' ? `記憶體用量偏高：${mem}。${who}`
      : kind === 'disk' ? `磁碟空間不足：${r.disk!.root} 所在磁碟只剩 ${gb(r.disk!.free)} GB。`
      : `記憶體快滿了（${Math.round(memPercent(r))}%）。${idle.length ? `可以先關掉閒置的：${idle.join('、')}。` : '目前沒有閒置的格子可以關。'}${who}`
    notify({ type: 'resource', source: '', ...(at && kind !== 'critical' ? { tab: at.tab, slot: at.slot } : {}), text, important: kind === 'critical' })
    if (settings().emailEnabled && settings().channels.resource === 'both') gate.deliver(buildNote(`【硬體資源】${{ cpu: 'CPU 持續滿載', mem: '記憶體用量偏高', disk: '磁碟空間不足', critical: '記憶體快滿了' }[kind]}`, text), '硬體資源').catch((e: Error) => report(`Email 寄送失敗：硬體資源（${e.message}）`))
  }
  const fakeFile = TEST ? process.env.PAWDECK_FAKE_RESOURCES : undefined
  const monitor = new ResourceMonitor({
    roots: () => Object.fromEntries(d.config.tabs.flatMap((t) => t.slots).map((s) => [s.id, ptys.pid(s.id)] as const).filter(([, pid]) => pid > 0)),
    root: () => settings().workRoot, limits: () => settings().resource, probe: () => probe.read(), alert: resourceAlert, push: (r) => send('resources', r),
    fake: fakeFile ? () => readJsonFile<{ cpu?: number; mem?: number; diskFree?: number }>(fakeFile) : undefined
  })
  if (!(TEST && process.env.PAWDECK_NO_MONITOR)) monitor.start()
  ipcMain.handle('resources', () => monitor.snapshot())

  ipcMain.handle('snapshot', () => d.snapshot())
  ipcMain.handle('action', async (_e, a: Action) => {
    const r = await d.dispatch(a)
    if (a.type === 'saveSettings' && a.patch.autostart !== undefined) applySystem()
    if (a.type === 'saveSettings' && a.patch.quiet) void gate.flush()
    return r
  })
  ipcMain.handle('pty:attach', (_e, id: string) => ptys.attach(id))
  ipcMain.on('pty:input', (_e, id: string, data: string) => d.userInput(id, data))
  ipcMain.on('pty:resize', (_e, id: string, cols: number, rows: number) => ptys.resize(id, cols, rows))
  ipcMain.on('pty:ack', (_e, id: string, n: number) => ptys.ack(id, n))
  ipcMain.on('pty:promptGone', (_e, id: string) => d.promptGone(id))
  ipcMain.handle('clipboard:read', () => clipboard.readText())
  ipcMain.on('clipboard:write', (_e, text: string) => clipboard.writeText(text))
  ipcMain.handle('pickFolder', async (_e, start?: string) => {
    const r = await dialog.showOpenDialog(win!, { title: '選擇工作資料夾', defaultPath: start || homedir(), properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle('listFolders', () => listFolders(d.config.settings.workRoot))
  const petsDir = join(dataDir, 'pets')
  const pets = new PetStore(petsDir, (p) => askClaude(p, TEST && process.env.PAWDECK_PET_TIMEOUT ? Number(process.env.PAWDECK_PET_TIMEOUT) : undefined))
  petName = () => pets.load(d.config.settings.pet.current)?.pet.name ?? '阿財'
  ipcMain.handle('pet:load', () => {
    const custom = d.config.settings.pet.current === 'acai' ? null : pets.load(d.config.settings.pet.current)
    return { ...loadPetPack(join(petsDir, 'acai'), report), ...(custom ? { custom } : {}) }
  })
  ipcMain.handle('pet:list', () => pets.list().map((p) => pets.load(p.id)))
  ipcMain.handle('pet:generate', async (_e, o: { what: string; name: string; image: string | null; fresh?: boolean }) => {
    try { return { draft: await pets.generate(o) } } catch (e) { return { error: (e as Error).message } }
  })
  ipcMain.handle('pet:apply', async (_e, id: string) => {
    try { return await d.dispatch({ type: 'saveSettings', patch: { pet: { ...d.config.settings.pet, current: pets.apply(id) } } }) } catch (e) { return { ok: false, error: (e as Error).message } }
  })
  ipcMain.handle('pet:remove', async (_e, id: string) => {
    if (d.config.settings.pet.current === id) await d.dispatch({ type: 'saveSettings', patch: { pet: { ...d.config.settings.pet, current: 'acai' } } })
    pets.remove(id)
  })
  ipcMain.on('openPets', () => void shell.openPath(join(dataDir, 'pets', 'acai')))
  ipcMain.on('openActivity', () => { mkdirSync(activityDir, { recursive: true }); void shell.openPath(activityDir) })
  ipcMain.on('badge', (_e, url: string | null, count: number) => {
    win?.setOverlayIcon(url ? nativeImage.createFromDataURL(url) : null, url ? `${count} 則未讀訊息` : '')
    tray?.setToolTip(count ? `PawDeck：${count} 則未讀訊息` : 'PawDeck')
  })

  ipcMain.handle('notices', () => center.list())
  ipcMain.on('notices:mark', (_e, ids: string[] | 'all') => center.mark(ids))
  ipcMain.on('notices:clear', (_e, type?: NoticeType) => center.clear(type))
  ipcMain.on('openFolder', (_e, which: 'data' | 'logs') => { mkdirSync(logDir, { recursive: true }); void shell.openPath(which === 'logs' ? logDir : dataDir) })
  ipcMain.handle('backup:export', async (_e, to?: string) => {
    const path = TEST && to ? to : (await dialog.showSaveDialog(win!, { title: '匯出備份', defaultPath: join(app.getPath('documents'), `PawDeck-備份-${new Date().toISOString().slice(0, 10)}.json`), filters: [{ name: 'PawDeck 備份', extensions: ['json'] }] })).filePath
    if (!path) return null
    try { writeFileSync(path, makeBackup(d.config, pets, petsDir), 'utf8'); return { path } } catch (e) { return { error: `無法匯出：${(e as Error).message}` } }
  })
  ipcMain.handle('backup:import', async (_e, from?: string) => {
    const path = TEST && from ? from : (await dialog.showOpenDialog(win!, { title: '匯入備份', properties: ['openFile'], filters: [{ name: 'PawDeck 備份', extensions: ['json'] }] })).filePaths[0]
    if (!path) return null
    try {
      const b = readBackup(readFileSync(path, 'utf8'))
      const running = [...d.machines.values()].filter((m) => m.alive && m.status !== 'ended').length
      if (!TEST) {
        const r = await dialog.showMessageBox(win!, { type: 'warning', buttons: ['取消', '匯入並取代'], defaultId: 0, cancelId: 0, noLink: true, title: '匯入備份', message: '匯入會取代目前所有設定、分頁與格子。', detail: running ? `會中斷 ${running} 個執行中的格子。` : '' })
        if (r.response !== 1) return null
      }
      restorePets(b.pets, petsDir)
      d.replaceConfig(b.config)
      applySystem()
      return { path, needPassword: !!b.config.settings.smtp.user && !d.config.smtpPasswordEnc }
    } catch (e) { return { error: `無法匯入：${(e as Error).message}` } }
  })
  const applySystem = (): void => { if (app.isPackaged && !TEST) app.setLoginItemSettings({ openAtLogin: d.config.settings.autostart }) }

  const saveBounds = (): void => {
    if (TEST || !win || win.isMinimized()) return
    d.config.bounds = { ...win.getNormalBounds(), maximized: win.isMaximized() }
    store.save(d.config)
  }

  const b = d.config.bounds
  const visible = b && screen.getAllDisplays().some(({ workArea: w }) => b.x < w.x + w.width - 80 && b.x + b.width > w.x + 80 && b.y >= w.y - 20 && b.y < w.y + w.height - 80)
  win = new BrowserWindow({
    width: b?.width ?? 1500, height: b?.height ?? 920, ...(visible ? { x: b.x, y: b.y } : {}),
    ...(TEST ? { x: -20000, y: -20000, width: 1500, height: 920, skipTaskbar: true, focusable: false } : {}),
    minWidth: 640, minHeight: 420, show: false, title: 'PawDeck', icon: iconPath, backgroundColor: '#14171c', autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false }
  })
  Menu.setApplicationMenu(null) // 避免選單快捷鍵吃掉終端機按鍵
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('render-process-gone', (_e, info) => {
    log(`畫面程序結束：${info.reason}`)
    if (!quitting) win?.webContents.reload()
  })
  win.once('ready-to-show', () => {
    if (TEST) win!.showInactive()
    else { if (b?.maximized) win!.maximize(); win!.show() }
  })
  // backgroundThrottling 關閉後網頁收不到隱藏事件，由這裡告知
  const w = win
  for (const ev of ['show', 'hide', 'minimize', 'restore'] as const) w.on(ev as 'show', () => { const seen = w.isVisible() && !w.isMinimized(); send('visible', seen); monitor.setVisible(seen) })
  win.on('resized', saveBounds)
  win.on('moved', saveBounds)
  win.on('close', (e) => {
    saveBounds()
    if (quitting) return
    e.preventDefault()
    const action = d.config.settings.closeAction
    if (action === 'tray') return win!.hide()
    if (action === 'quit') return void quit()
    void dialog.showMessageBox(win!, { type: 'question', buttons: ['縮到系統匣', '結束程式', '取消'], defaultId: 0, cancelId: 2, noLink: true, title: 'PawDeck', message: '要縮到系統匣，還是結束程式？', detail: '縮到系統匣時 agent 會繼續執行。可在設定裡固定選擇。' })
      .then((r) => { if (r.response === 0) win?.hide(); else if (r.response === 1) void quit() })
  })
  win.on('closed', () => { win = null })

  function show(): void { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus() }
  const quit = async (): Promise<void> => {
    const busy = d.busySlots()
    if (busy.length && !TEST) {
      const r = await dialog.showMessageBox({
        type: 'warning', buttons: ['取消', '結束並中斷'], defaultId: 0, cancelId: 0, noLink: true, title: 'PawDeck',
        message: `還有 ${busy.length} 格正在執行，確定要結束嗎？`, detail: busy.join('\n')
      })
      if (r.response !== 1) return
    }
    quitting = true
    app.quit()
  }
  if (!TEST) {
    tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }))
    tray.setToolTip('PawDeck')
    tray.setContextMenu(Menu.buildFromTemplate([{ label: '開啟 PawDeck', click: show }, { type: 'separator' }, { label: '結束 PawDeck', click: () => void quit() }]))
    tray.on('click', show)
  }
  app.on('second-instance', show)
  let ending: Beat['end'] = 'quit'
  const beat = setInterval(() => {
    const events = tracker.tick(Date.now())
    if (events.length) { saveUsage(); changed(); events.forEach(onUsage) }
    void gate.flush()
    d.checkHooks()
  }, TEST ? 1000 : 30_000)
  if (d.config.settings.hooksWanted) d.checkHooks(true)
  else if (d.config.tabs.length && !d.snapshot().hooks.installed) notify({ type: 'error', source: '', text: 'hooks 未安裝，無法偵測 agent 狀態', important: true, action: 'hooks' })
  app.on('before-quit', (e) => {
    if (!quitting) { e.preventDefault(); void quit() }
  })
  app.on('will-quit', () => { beatNow(ending); watchdog.stop(); monitor.stop(); probe.close(); clearInterval(heart); clearInterval(pulse); clearInterval(beat); notifier.dispose(); server.stop(); ptys.killAll() })
  win.on('session-end', () => { quitting = true; ending = 'shutdown'; clearInterval(heart); beatNow(ending) }) // Windows 登出或關機時不擋

  if (process.env.ELECTRON_RENDERER_URL) await win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else await win.loadFile(join(__dirname, '../renderer/index.html'))
  void d.refreshAuth()
}

/** 舊版還開著或搬移失敗：回傳 true＝使用者選擇不搬移、以全新設定開始 */
async function startFresh(m: { state: 'running' } | { state: 'failed'; error: string }): Promise<boolean> {
  log(m.state === 'running' ? `${LEGACY_NAME} 仍在執行，尚未搬移` : `搬移失敗：${m.error}`)
  if (TEST) { app.exit(3); return false }
  const r = await dialog.showMessageBox({
    type: 'warning', buttons: ['重試', '不搬移，以全新設定開始', '結束'], defaultId: 0, cancelId: 2, noLink: true, title: 'PawDeck',
    message: m.state === 'running' ? `請先結束 ${LEGACY_NAME}` : `無法搬移 ${LEGACY_NAME} 的設定`,
    detail: m.state === 'running' ? `PawDeck 要把 ${LEGACY_NAME} 的設定與分頁搬過來，但它還在執行。請在系統匣圖示按右鍵結束它，再按「重試」。` : `${m.error}\n\n舊資料沒有被更動。`
  })
  if (r.response === 1) return true
  if (r.response === 0) app.relaunch()
  app.exit(0)
  return false
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // 測試只搬指定的資料夾，不會碰到真正的舊資料
  const legacyDir = TEST ? process.env.PAWDECK_LEGACY_DATA : process.env.PAWDECK_USER_DATA ? undefined : join(app.getPath('appData'), LEGACY_NAME)
  if (legacyDir) moved = migrate(legacyDir, dataDir)
  process.on('uncaughtException', (e) => log(`未處理的錯誤：${e.stack ?? e.message}`))
  process.on('unhandledRejection', (e) => log(`未處理的 Promise 錯誤：${String((e as Error)?.stack ?? e)}`))
  app.on('window-all-closed', () => { if (quitting) app.quit() })
  void app.whenReady().then(main).catch((e: Error) => {
    log(`啟動失敗：${e.stack}`)
    if (!TEST) dialog.showErrorBox('PawDeck 無法啟動', e.message)
    app.exit(1)
  })
}
