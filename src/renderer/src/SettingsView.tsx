import { useEffect, useState } from 'react'
import type { Settings, SmtpConfig, Snapshot } from '../../shared/types'
import { CustomPets } from './pet/CustomPets'
import avatar from './pet/avatar.svg'
import { MoreSettings } from './SettingsMore'
import { useAct } from './ui'

export function SettingsView({ snap }: { snap: Snapshot }) {
  const act = useAct()
  const s = snap.settings
  const [smtp, setSmtp] = useState<SmtpConfig>(s.smtp)
  const [root, setRoot] = useState(s.workRoot)
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState<Record<string, string>>({})
  useEffect(() => setRoot(s.workRoot), [s.workRoot])
  const save = (patch: Partial<Settings>): void => { void act({ type: 'saveSettings', patch }) }
  const pet = (p: Partial<Settings['pet']>): void => save({ pet: { ...s.pet, ...p } })
  const say = (k: string, t: string): void => setMsg((m) => ({ ...m, [k]: t }))

  const saveRoot = async (p: string): Promise<void> => {
    if (p.trim() === s.workRoot) return
    const r = await act({ type: 'setWorkRoot', path: p })
    if (r && 'error' in r) setRoot(s.workRoot)
  }
  const saveMail = async (): Promise<boolean> => {
    const r1 = await act({ type: 'saveSettings', patch: { smtp } })
    if (!r1 || 'error' in r1) return false
    if (pw) {
      const r2 = await act({ type: 'setSmtpPassword', password: pw })
      if (!r2 || 'error' in r2) return false
      setPw('')
    }
    say('mail', '已儲存')
    return true
  }
  const test = async (): Promise<void> => {
    if (!(await saveMail())) return
    say('mail', '寄送中…')
    const r = await act({ type: 'sendTestMail' }, true)
    say('mail', r && 'error' in r ? `寄送失敗：${r.error}` : `測試信已寄到 ${smtp.to}`)
  }
  const gmail = (): void => setSmtp({ ...smtp, host: 'smtp.gmail.com', port: 465, secure: true })
  const mailField = (k: 'host' | 'user' | 'from' | 'to', label: string, ph = ''): React.JSX.Element =>
    <label>{label}<input value={smtp[k]} placeholder={ph} onChange={(e) => setSmtp({ ...smtp, [k]: e.target.value })} data-test={`smtp-${k}`} /></label>
  const num = (v: string): number => Math.max(0, Number(v) || 0)

  return (
    <div className="settings">
      <section>
        <h2>一般</h2>
        <label>工作根目錄
          <span className="row">
            <input value={root} onChange={(e) => setRoot(e.target.value)} onBlur={() => void saveRoot(root)} data-test="root" />
            <button onClick={() => void window.deck.pickFolder(root).then((p) => { if (p) { setRoot(p); void saveRoot(p) } })}>瀏覽…</button>
          </span>
          <small>「新任務」的資料夾會建在這裡。</small>
        </label>
        <label>預設格數（1–16，新分頁開出來的格數）<Num value={s.defaultSlots} min={1} max={16} onSave={(n) => save({ defaultSlots: n })} test="defaultSlots" /></label>
        <label>預設欄數（0＝自動）<Num value={s.defaultCols} min={0} max={16} onSave={(n) => save({ defaultCols: n })} test="defaultCols" /></label>
        <label>預設啟動指令<input key={s.defaultCommand} defaultValue={s.defaultCommand} onBlur={(e) => save({ defaultCommand: e.target.value.trim() })} /><small>留空＝只開 PowerShell</small></label>
        <label className="check"><input type="checkbox" checked={s.activityLog} onChange={(e) => save({ activityLog: e.target.checked })} />保存活動紀錄（每輪結束記下 agent 的最後訊息，阿財靠它找資料）</label>
        <div className="actions left"><button onClick={() => window.deck.openActivity()}>開啟紀錄資料夾</button></div>
      </section>
      <section id="mail">
        <h2>Email 通知</h2>
        <label className="check"><input type="checkbox" checked={s.emailEnabled} onChange={(e) => save({ emailEnabled: e.target.checked })} />啟用 Email 通知（各格可再用 ✉ 單獨關閉）</label>
        <label>【完成】門檻：本輪至少幾分鐘才寄（0＝每輪都寄）<Num value={s.minTurnSec / 60} min={0} max={999} step={0.5} onSave={(n) => save({ minTurnSec: n * 60 })} test="minTurn" /></label>
        <label>【待決議】門檻：等你處理超過幾分鐘才寄<Num value={s.decisionSec / 60} min={0} max={999} step={0.5} onSave={(n) => save({ decisionSec: n * 60 })} test="decision" /></label>
        <div className="actions left"><button onClick={gmail}>套用 Gmail 預設</button></div>
        {mailField('host', 'SMTP 主機')}
        <label>埠<input type="number" value={smtp.port} onChange={(e) => setSmtp({ ...smtp, port: num(e.target.value) })} data-test="smtp-port" /></label>
        <label className="check"><input type="checkbox" checked={smtp.secure} onChange={(e) => setSmtp({ ...smtp, secure: e.target.checked })} data-test="smtp-secure" />SSL（465 埠請勾選；587 埠不勾，會自動使用 STARTTLS）</label>
        {mailField('user', '帳號')}
        <label>SMTP 密碼（Gmail 請用應用程式密碼）
          <input type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} placeholder={snap.hasSmtpPassword ? '已儲存；要更換才需輸入' : '尚未設定'} />
          <small>以 Windows 加密後存在這台電腦。</small>
        </label>
        {mailField('from', '寄件人', '留空＝與帳號相同')}
        {mailField('to', '收件人（多個用逗號分隔）', 'you@example.com')}
        <div className="actions left">
          <button className="primary" onClick={() => void saveMail()} data-test="mail-save">儲存</button>
          <button onClick={() => void test()} data-test="mail-test">寄測試信</button>
          <span>{msg.mail}</span>
        </div>
      </section>
      <section id="hooks">
        <h2>Hooks</h2>
        <p>PawDeck 靠 Claude Code hooks 得知每格的狀態，靠 status line 取得帳號用量（已有自己的 status line 會保留）。在 PawDeck 以外開的 agent 不受影響。</p>
        <p>狀態：<b data-test="hooks">{snap.hooks.installed ? '已安裝' : snap.hooks.partial ? '需要修復' : '未安裝'}</b><br /><small>{snap.hooks.path}（安裝前會自動備份）</small></p>
        {snap.hooks.issues.length > 0 && <ul data-test="hook-issues">{snap.hooks.issues.map((x) => <li key={x}>{x}</li>)}</ul>}
        {snap.hooks.error && <p className="error">{snap.hooks.error}</p>}
        <div className="actions left">
          <button className="primary" onClick={() => void act({ type: 'installHooks' })} data-test="install-hooks">{snap.hooks.partial ? '一鍵修復' : '安裝 hooks'}</button>
          <button onClick={() => void act({ type: 'removeHooks' })}>移除 hooks</button>
        </div>
        <small>已經開著的 agent 要重新啟動才會套用。</small>
      </section>
      <section>
        <h2>阿財</h2>
        <img className="photo" src={avatar} alt="阿財" />
        <label className="check"><input type="checkbox" checked={s.pet.show} onChange={(e) => pet({ show: e.target.checked })} data-test="pet-show" />顯示阿財（隱藏後仍可用「問阿財」）</label>
        <label>大小<select value={s.pet.size} onChange={(e) => pet({ size: e.target.value as Settings['pet']['size'] })}><option value="small">小</option><option value="medium">中</option><option value="large">大</option></select></label>
        <label>活動力<select value={s.pet.energy} onChange={(e) => pet({ energy: e.target.value as Settings['pet']['energy'] })}><option value="quiet">安靜</option><option value="normal">普通</option><option value="lively">活潑</option></select></label>
        <label className="check"><input type="checkbox" checked={s.pet.bubbles} onChange={(e) => pet({ bubbles: e.target.checked })} />狀態提醒泡泡</label>
        <label className="check"><input type="checkbox" checked={s.pet.sound} onChange={(e) => pet({ sound: e.target.checked })} />音效</label>
        <label className="check"><input type="checkbox" checked={s.pet.focus} onChange={(e) => pet({ focus: e.target.checked })} />專心模式（只待在角落，仍用泡泡提醒）</label>
        <CustomPets settings={s} />
        <div className="actions left"><button onClick={() => window.deck.openPets()}>開啟造型包資料夾</button></div>
      </section>
      <section>
        <h2>Claude 帳號</h2>
        <p data-test="auth">{snap.auth.error ?? (!snap.auth.checked ? '查詢中…' : snap.auth.loggedIn ? `已登入：${snap.auth.email ?? '（未提供 email）'}　方案：${snap.auth.plan ?? '不明'}` : '未登入')}</p>
        <div className="actions left">
          <button onClick={() => void act({ type: 'refreshAuth' })}>重新整理</button>
          <button onClick={() => { void act({ type: 'startLogin' }); dispatchEvent(new Event('open-home')) }}>登入／切換帳號</button>
        </div>
        <small>會在首頁開一個小終端機執行官方登入流程，登入在瀏覽器完成，PawDeck 不會經手你的帳號密碼。</small>
      </section>
      <MoreSettings snap={snap} save={save} />
    </div>
  )
}

function Num({ value, min, max, step, onSave, test }: { value: number; min: number; max: number; step?: number; onSave: (n: number) => void; test: string }) {
  const [v, set] = useState(String(value))
  useEffect(() => set(String(value)), [value])
  const commit = (): void => {
    const n = Math.min(max, Math.max(min, v.trim() === '' || !Number.isFinite(Number(v)) ? value : Number(v)))
    set(String(n))
    if (n !== value) onSave(n)
  }
  return <input type="number" min={min} max={max} step={step ?? 1} value={v} data-test={test} onChange={(e) => set(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />
}
export { Num }
