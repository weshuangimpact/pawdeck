import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { readBackup } from '../../src/main/backup'
import { HOOK_EVENTS, HooksInstaller } from '../../src/main/hooksInstaller'
import { migrate } from '../../src/main/legacy'
import { parseActivity } from '../../src/main/recent'
import { defaultConfig } from '../../src/main/config'

let box: string, from: string, to: string
const put = (p: string, s: string | Buffer): void => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, s) }
beforeEach(() => { box = mkdtempSync(join(tmpdir(), 'pd 升級-')); from = join(box, 'AgentDeck'); to = join(box, 'PawDeck') })

describe('資料夾搬移', () => {
  const files = { 'Local State': '{"os_crypt":{}}', 'notifications.json': '[]', 'usage.json': '{}', 'activity/2026-12.md': '紀錄', 'pets/acai/pet.json': '{}', 'pets/c-12345678/photo.png': Buffer.from([0, 255, 13, 10]), 'config.json': '{"version":1}' }
  const fill = (): void => { for (const [f, s] of Object.entries(files)) put(join(from, f), s) }

  it('逐檔相同、舊資料夾保留並留下說明檔，不搬快取、hook 腳本與紀錄檔', () => {
    fill(); put(join(from, 'Cache/x'), 'x'); put(join(from, 'hooks/relay.ps1'), 'x'); put(join(from, 'logs/a.log'), 'x')
    expect(migrate(from, to)).toEqual({ state: 'done', files: 7 })
    for (const [f, s] of Object.entries(files)) { expect(readFileSync(join(to, f))).toEqual(Buffer.from(s as string)); expect(readFileSync(join(from, f))).toEqual(Buffer.from(s as string)) }
    expect(readdirSync(to).sort()).toEqual(['Local State', 'activity', 'config.json', 'notifications.json', 'pets', 'usage.json'])
    expect(readFileSync(join(from, '已搬移到 PawDeck.txt'), 'utf8')).toContain(to)
  })
  it('只搬一次：PawDeck 已有設定就不覆蓋；沒有舊資料就什麼都不做', () => {
    expect(migrate(from, to)).toEqual({ state: 'none' }); expect(existsSync(to)).toBe(false)
    fill(); put(join(to, 'config.json'), '{"mine":1}'); expect(migrate(from, to)).toEqual({ state: 'none' }); expect(readFileSync(join(to, 'config.json'), 'utf8')).toBe('{"mine":1}')
  })
  it('中途失敗：回報原因、不產生 config.json，排除後可以重試', () => {
    fill(); put(join(to, 'activity'), '擋路的檔案'); expect(migrate(from, to).state).toBe('failed'); expect(existsSync(join(to, 'config.json'))).toBe(false); expect(existsSync(join(from, 'config.json'))).toBe(true)
    expect(migrate(from, join(box, '另一個')).state).toBe('done')
  })
})

describe('settings.json 的舊項目', () => {
  // AgentDeck 1.0.2 寫入的實際格式
  const relay = "if ($env:AGENTDECK_SLOT) { Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force -ErrorAction SilentlyContinue; & 'C:\\Users\\you\\AppData\\Roaming\\AgentDeck\\hooks\\relay.ps1' }"
  const exe = 'C:/Users/you/AppData/Roaming/AgentDeck/hooks/agentdeck-status.exe'
  const old = (line: string): object => ({ theme: 'dark', hooks: Object.fromEntries(HOOK_EVENTS.map((e) => [e, [...(e === 'Stop' ? [{ hooks: [{ type: 'command', command: 'echo mine' }] }] : []), { hooks: [{ type: 'command', shell: 'powershell', command: relay, async: true, timeout: 10 }] }]])), statusLine: { type: 'command', command: line } })
  const original = '{\n  "theme": "dark",\n  "hooks": {\n    "Stop": [\n      {\n        "hooks": [{ "type": "command", "command": "echo mine" }]\n      }\n    ]\n  },\n  "statusLine": { "type": "command", "command": "my-line --x" }\n}\n'
  const make = (): { i: HooksInstaller; file: string } => {
    const file = join(box, 'settings.json'), r = join(box, 'hooks', 'relay.ps1'); mkdirSync(join(box, 'hooks')); copyFileSync('resources/relay.ps1', r)
    return { file, i: new HooksInstaller(file, r, join(box, 'hooks', 'pawdeck-status.exe'), true) }
  }

  it.each([['Git Bash 包裝', `'${exe}' --tee | {\nmy-line --x\n}`], ['PowerShell 包裝', `& '${exe}' --wrap ${Buffer.from('my-line --x').toString('base64')}`]])('%s：換成 PawDeck 的、先備份、保留使用者自己的；移除後還原成最初內容', (_n, line) => {
    const { i, file } = make(), before = JSON.stringify(old(line), null, 2); writeFileSync(file, before); writeFileSync(`${file}.agentdeck-bak-20261201-000000000`, original)
    expect(i.hasLegacy()).toBe(true); expect(i.status().installed).toBe(false)
    i.install(); const text = readFileSync(file, 'utf8'), v = JSON.parse(text)
    expect(text).not.toMatch(/agentdeck/i); expect(i.hasLegacy()).toBe(false); expect(i.status().installed).toBe(true)
    for (const e of HOOK_EVENTS) expect(v.hooks[e]).toHaveLength(e === 'Stop' ? 2 : 1)
    expect(v.hooks.Stop[0].hooks[0].command).toBe('echo mine'); expect(v.statusLine.command).toContain('my-line --x')
    const bak = readdirSync(box).filter((f) => f.includes('.pawdeck-bak-')); expect(bak).toHaveLength(1); expect(readFileSync(join(box, bak[0]), 'utf8')).toBe(before)
    i.remove(); expect(readFileSync(file, 'utf8')).toBe(original)
  })
  it('原本沒有 status line：換完再移除不會留下殘骸', () => {
    const { i, file } = make(); writeFileSync(file, JSON.stringify(old(`'${exe}'`))); i.install(); i.remove(); const v = JSON.parse(readFileSync(file, 'utf8'))
    expect(v.statusLine).toBeUndefined(); expect(Object.keys(v.hooks)).toEqual(['Stop'])
  })
  it('乾淨的設定檔不算舊版', () => { const { i, file } = make(); expect(i.hasLegacy()).toBe(false); writeFileSync(file, original); expect(i.hasLegacy()).toBe(false); i.install(); expect(i.hasLegacy()).toBe(false) })
})

it('舊的活動紀錄與備份檔仍可讀取', () => {
  const md = '<!-- agentdeck:begin -->\n## 2026-12-01 10:20:30｜分頁 1／示範\n\n- 資料夾：C:\\demo\n- 耗時：1 分\n- agent 最後訊息：\n\n完成了\n<!-- agentdeck:end -->\n\n'
  expect(parseActivity(md + md.replace(/agentdeck/g, 'pawdeck').replace('完成了', '又完成了')).map((x) => x.text)).toEqual(['完成了', '又完成了'])
  const { settings } = defaultConfig(); expect(readBackup(JSON.stringify({ agentdeckBackup: 1, config: { settings, tabs: [] }, pets: [] })).config.settings.defaultSlots).toBe(4)
  expect(() => readBackup(JSON.stringify({ config: { settings, tabs: [] } }))).toThrow()
})
