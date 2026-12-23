import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simpleParser, type ParsedMail } from 'mailparser'
import { SMTPServer } from 'smtp-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { appendActivity } from '../../src/main/activity'
import { defaultSettings } from '../../src/main/config'
import { buildMail, markdownToHtml, sendMail, subjectFor } from '../../src/main/mail'
import { Notifier } from '../../src/main/notifier'

const got: ParsedMail[] = []
let server: SMTPServer, port = 0
const settings = { ...defaultSettings(), minTurnSec: 120, decisionSec: 0 }
beforeAll(async () => {
  server = new SMTPServer({ authOptional: true, disabledCommands: ['STARTTLS'], onData: (s, _x, cb) => { void simpleParser(s).then((m) => { got.push(m); cb() }) } })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); port = (server.server.address() as { port: number }).port
  settings.smtp = { host: '127.0.0.1', port, secure: false, user: '', from: 'deck@example.com', to: 'a@example.com, b@example.com' }
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))
beforeEach(() => { got.length = 0 })

const LONG = ['# 設計 初稿 完成', '', '完成 **三項**，細節如下：', '', '| 項目 | 金額 | 狀態 |', '|---|---:|---|', '| 影片 | NT$120,000 | 完成 |', '', '```ts', 'const x: string = `<b>${"值"}</b>` // 不可被吃掉', 'if (a < b && c > d) run()', '```', '',
  ...Array.from({ length: 260 }, (_, i) => `${i + 1}. 第 ${i + 1} 點：檢查「請求項」與 C:\\projects\\案件_${i}.docx 是否一致。`), '', '<script>alert(1)</script>', '.', '最後一行，要問您：A 或 B？'].join('\n')
const wait = async (n: number) => { for (let i = 0; i < 100 && got.length < n; i++) await new Promise((r) => setTimeout(r, 50)) }
const setup = (o: { email?: boolean; gapMs?: number; send?: () => Promise<void> } = {}) => {
  const state = { attentionSeq: 1 }; const errors: string[] = []
  const n = new Notifier({ settings: () => settings, gapMs: o.gapMs ?? 0, retryMs: 5, onError: (e) => errors.push(e), send: o.send ?? ((m) => sendMail(settings.smtp, '', m)),
    slot: () => ({ tab: '設計', attentionSeq: state.attentionSeq, agent: { note: '初稿', color: 0, cwd: 'C:\\projects\\示範案', command: 'claude', email: o.email ?? true } }) })
  const stop = (body: string, took = 300000) => n.handle('s', { type: 'turnEnd', start: Date.now() - took, end: Date.now(), payload: { hook_event_name: 'Stop', last_assistant_message: body } })
  return { n, state, errors, stop }
}

describe('信件', () => {
  it('主旨格式', () => {
    expect(subjectFor({ kind: '完成', tab: '設計', note: '初稿', cwd: 'C:\\projects\\示範案\\' })).toBe('【完成】設計／初稿（示範案）')
    expect(subjectFor({ kind: '待決議', tab: '設計', note: '', cwd: 'C:\\projects\\示範案' })).toBe('【待決議】設計／示範案（示範案）')
  })
  it('超過 5,000 字的訊息經 SMTP 後逐字相同', async () => {
    expect(LONG.length).toBeGreaterThan(5000)
    const { stop } = setup(); await stop(LONG); await wait(1)
    const m = got[0]; expect(m.subject).toBe('【完成】設計／初稿（示範案）')
    expect(m.text!.replace(/\r\n/g, '\n').split('\n\n-- \n')[0]).toBe(LONG)
    expect(m.to && !Array.isArray(m.to) && m.to.value).toHaveLength(2)
    const html = m.html as string
    expect(html).toContain('<table'); expect(html).toContain('NT$120,000'); expect(html).not.toMatch(/<script/i); expect(html).toContain('&lt;script&gt;alert(1)'); expect(html).toContain('C:\\projects\\示範案')
    const plain = html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    for (let i = 0; i < 260; i++) expect(plain).toContain(`第 ${i + 1} 點：檢查「請求項」與 C:\\projects\\案件_${i}.docx 是否一致。`)
    expect(plain).toContain('const x: string = `<b>${"值"}</b>` // 不可被吃掉')
    mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/sample_mail_done.html', html)
  })
  it('消毒', () => {
    const h = markdownToHtml('<img src=x onerror=alert(1)> [x](javascript:alert(1)) ![p](http://t/x.png) <a href="data:x" onclick=1>q</a>')
    const tags = h.match(/<[^>]+>/g)!.join('')
    expect(tags).not.toMatch(/<img|<script|javascript:|data:|onclick|onerror/i)
  })
  it('待決議：附工具內容、問題選項與最近一則訊息；解除後不寄', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ad-tr-')), 't.jsonl')
    const line = (type: string, content: unknown, id?: string) => JSON.stringify({ type, message: { id, content } })
    writeFileSync(f, [line('user', '開始'), line('assistant', [{ type: 'text', text: '建議選 A，因為**較便宜**。' }], 'm1'), line('assistant', [{ type: 'tool_use', id: 'u1', name: 'AskUserQuestion', input: { questions: [{ question: '要用哪個版本？', options: [{ label: 'A 版', description: '便宜' }, { label: 'B 版' }] }] } }], 'm1'),
      line('assistant', [{ type: 'tool_use', id: 'u2', name: 'Bash', input: { command: 'rm -r "舊資料"' } }], 'm1')].join('\n'))
    const { n, state } = setup()
    const e = { type: 'attention' as const, seq: 1, at: Date.now(), start: Date.now() - 5000, payload: { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission', transcript_path: f } }
    await n.handle('s', e); await wait(1)
    expect(got[0].subject).toBe('【待決議】設計／初稿（示範案）')
    for (const s of ['Claude needs your permission', '要用哪個版本？', 'A 版', 'B 版', 'rm -r "舊資料"', '建議選 A，因為**較便宜**。']) expect(got[0].text).toContain(s)
    mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/sample_mail_decision.html', got[0].html as string)
    await n.handle('s', e); state.attentionSeq = 2; await new Promise((r) => setTimeout(r, 200)); expect(got).toHaveLength(1)
  })
  it('低於門檻、該格關閉時不寄；60 秒內第二封延後而不遺失；失敗會回報', async () => {
    await setup().stop('短', 1000); await setup({ email: false }).stop('關'); await new Promise((r) => setTimeout(r, 150)); expect(got).toHaveLength(0)
    const a = setup({ gapMs: 600 }); await a.stop('一'); await wait(1); await a.stop('二'); await new Promise((r) => setTimeout(r, 200)); expect(got).toHaveLength(1); await wait(2); expect(got[1].text).toMatch(/^二/)
    const b = setup({ send: async () => { throw new Error('連不上') } }); await b.stop('x'); await new Promise((r) => setTimeout(r, 100)); expect(b.errors[0]).toContain('連不上')
  })
  it('活動紀錄逐字保存，連續寫入不損毀', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ad-act-')); const end = new Date(2026, 11, 23, 9).getTime(); let file = ''
    for (let i = 0; i < 50; i++) file = appendActivity(dir, { tab: '設計', note: `n${i}`, cwd: 'C:\\x', start: end - 61000, end, body: `${i}:${LONG}` })
    const parts = readFileSync(file, 'utf8').split('<!-- pawdeck:begin -->\n').slice(1); expect(file).toMatch(/2026-12\.md$/); expect(parts).toHaveLength(50)
    parts.forEach((p, i) => expect(p.split('- agent 最後訊息：\n\n')[1]).toBe(`${i}:${LONG}\n<!-- pawdeck:end -->\n\n`))
  })
  it('buildMail 純文字版以原文開頭', () => expect(buildMail({ kind: '完成', tab: 't', note: 'n', cwd: 'C:\\a', start: 1, end: 2, body: LONG }).text.startsWith(LONG)).toBe(true))
})
