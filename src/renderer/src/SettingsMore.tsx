import { useEffect, useState } from 'react'
import { version } from '../../../package.json'
import notices from '../../../THIRD_PARTY_NOTICES.md?raw'
import { comboOf, conflict, defaultShortcuts, SHORTCUTS, type ShortcutId } from '../../shared/keys'
import type { Channel, NoticeType, PermissionMode, Settings, Snapshot } from '../../shared/types'
import avatar from './pet/avatar.svg'
import { QuickEditor } from './Quick'
import { Num } from './SettingsView'
import { Modal } from './ui'

type Save = (p: Partial<Settings>) => void
export const PERMISSIONS: [PermissionMode, string][] = [['', '一般'], ['acceptEdits', '自動接受編輯'], ['plan', '計畫模式'], ['bypassPermissions', '略過所有權限（危險）']]
export const MODELS = [['', '依 Claude Code 設定'], ['opus', 'opus'], ['sonnet', 'sonnet'], ['haiku', 'haiku'], ['fable', 'fable']] as const

/** 權限模式選單：選「略過所有權限」要再確認一次 */
export function PermissionSelect({ value, onChange }: { value: PermissionMode; onChange: (v: PermissionMode) => void }) {
  const [ask, setAsk] = useState(false)
  return (
    <>
      <select value={value} onChange={(e) => { const v = e.target.value as PermissionMode; if (v === 'bypassPermissions') setAsk(true); else onChange(v) }} data-test="permission">{PERMISSIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      {value === 'bypassPermissions' && <small className="risk">agent 執行任何指令、修改或刪除檔案都不會先問你。</small>}
      {ask && <Modal title="確定要略過所有權限？" onClose={() => setAsk(false)}>
        <p className="risk">agent 會不經詢問就執行指令、修改與刪除檔案，也可能把資料傳到網路上。只建議用在可以整個丟掉的環境。</p>
        <div className="actions"><button autoFocus onClick={() => setAsk(false)}>取消</button><button className="danger" onClick={() => { setAsk(false); onChange('bypassPermissions') }}>我了解風險，仍要使用</button></div>
      </Modal>}
    </>
  )
}

const FONTS = ['Cascadia Mono', 'Cascadia Code', 'Consolas', 'Courier New', 'MingLiU']

export function MoreSettings({ snap, save }: { snap: Snapshot; save: Save }) {
  const s = snap.settings, look = (p: Partial<Settings['look']>): void => save({ look: { ...s.look, ...p } })
  const [capture, setCapture] = useState<ShortcutId | null>(null)
  const [keyError, setKeyError] = useState('')
  const [msg, setMsg] = useState('')
  const [legal, setLegal] = useState(false)
  useEffect(() => {
    if (!capture) return
    const h = (e: KeyboardEvent): void => {
      e.preventDefault(); e.stopPropagation()
      if (e.key === 'Escape') return setCapture(null)
      let c = comboOf(e)
      if (!c) return
      if (capture === 'tabN' || capture === 'slotN') { if (!/\+[1-9]$/.test(c)) return setKeyError('這一項請按「修飾鍵＋數字」'); c = c.replace(/[1-9]$/, '#') }
      const bad = conflict(s.shortcuts, capture, c)
      if (bad) return setKeyError(bad)
      save({ shortcuts: { ...s.shortcuts, [capture]: c } })
      setKeyError(''); setCapture(null)
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [capture, s.shortcuts])

  const backup = async (kind: 'export' | 'import'): Promise<void> => {
    const r = await (kind === 'export' ? window.deck.exportBackup() : window.deck.importBackup())
    if (r) setMsg(r.error ?? (kind === 'export' ? `已匯出到 ${r.path}` : `已還原。${'needPassword' in r && r.needPassword ? '請到「Email 通知」重新輸入 SMTP 密碼。' : ''}`))
  }
  const channel = (t: NoticeType, label: string): React.JSX.Element => <label>{label}<select value={s.channels[t]} onChange={(e) => save({ channels: { ...s.channels, [t]: e.target.value as Channel } })}><option value="both">阿財＋Email</option><option value="pet">只有阿財</option><option value="off">關閉</option></select></label>
  return (
    <>
      <section>
        <h2>外觀</h2>
        <label>主題<select value={s.look.theme} onChange={(e) => look({ theme: e.target.value as Settings['look']['theme'] })} data-test="theme"><option value="dark">深色</option><option value="light">淺色</option><option value="system">跟隨系統</option></select></label>
        <label>終端機字型<select value={s.look.font} onChange={(e) => look({ font: e.target.value })}>{[...new Set([s.look.font, ...FONTS])].map((f) => <option key={f}>{f}</option>)}</select></label>
        <label>字級（10–24）<Num value={s.look.fontSize} min={10} max={24} onSave={(n) => look({ fontSize: n })} test="fontSize" /></label>
        <label>格子邊框粗細（1–6）<Num value={s.look.border} min={1} max={6} onSave={(n) => look({ border: n })} test="border" /></label>
        <label className="check"><input type="checkbox" checked={s.look.contrast} onChange={(e) => look({ contrast: e.target.checked })} />加強狀態色（高對比）</label>
      </section>
      <section>
        <h2>視窗行為</h2>
        <label>按關閉鈕時<select value={s.closeAction} onChange={(e) => save({ closeAction: e.target.value as Settings['closeAction'] })}><option value="ask">每次詢問</option><option value="tray">縮到系統匣</option><option value="quit">結束程式</option></select></label>
        <label className="check"><input type="checkbox" checked={s.autostart} onChange={(e) => save({ autostart: e.target.checked })} />開機時自動啟動</label>
        <label className="check"><input type="checkbox" checked={s.keepAwake} onChange={(e) => save({ keepAwake: e.target.checked })} />有 agent 工作中時不讓電腦進入睡眠（螢幕仍會關閉）</label>
        <small>視窗的位置、大小、最大化與所在螢幕會自動記住。</small>
      </section>
      <section>
        <h2>新 agent 預設值</h2>
        <label>預設模型<select value={s.model} onChange={(e) => save({ model: e.target.value })}>{MODELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <div className="field">預設權限模式<PermissionSelect value={s.permission} onChange={(permission) => save({ permission })} /></div>
        <small>只套用在 claude 指令，新增每一格時都可以改。預設啟動指令在「一般」。</small>
      </section>
      <section>
        <h2>快速指令</h2>
        <small>顯示在每格標題列的 ⚡ 選單。某一格專用的指令，請從該格的 ⚡ 選單設定。</small>
        <QuickEditor key={JSON.stringify(s.quick)} value={s.quick} onSave={(quick) => save({ quick })} />
      </section>
      <section>
        <h2>快捷鍵</h2>
        <table className="keys"><tbody>{(Object.keys(SHORTCUTS) as ShortcutId[]).map((id) => (
          <tr key={id}><td>{SHORTCUTS[id][0]}</td><td><button data-test={`key-${id}`} className={capture === id ? 'primary' : ''} onClick={() => { setKeyError(''); setCapture(id) }}>{capture === id ? '請按下按鍵…（Esc 取消）' : s.shortcuts[id].replace('#', '1–9') || '（未設定）'}</button></td></tr>
        ))}</tbody></table>
        {keyError && <p className="error" data-test="key-error">{keyError}</p>}
        <div className="actions left"><button onClick={() => save({ shortcuts: defaultShortcuts() })}>還原預設</button></div>
      </section>
      <section>
        <h2>通知</h2>
        {channel('done', 'agent 完成')}{channel('decision', '待決議（等待授權／等你回覆）')}{channel('usage', '用量警告')}{channel('error', '系統錯誤')}{channel('silent', '久無動靜')}{channel('crash', '異常結束')}{channel('lost', '失聯（PawDeck 異常中止、休眠）')}{channel('resource', '硬體資源')}
        <label>工作中多久沒動靜就提醒（分鐘，0＝關閉；每格可在 ⚡ 選單另設）<Num value={s.silentMin} min={0} max={1440} onSave={(n) => save({ silentMin: n })} test="silent" /></label>
        <label className="check"><input type="checkbox" checked={s.desktop} onChange={(e) => save({ desktop: e.target.checked })} />Windows 桌面通知</label>
        <label className="check"><input type="checkbox" checked={s.quiet.enabled} onChange={(e) => save({ quiet: { ...s.quiet, enabled: e.target.checked } })} data-test="quiet" />Email 勿擾時段（累積到結束時合併成一封）</label>
        <span className="row"><input type="time" value={s.quiet.from} onChange={(e) => e.target.value && save({ quiet: { ...s.quiet, from: e.target.value } })} aria-label="開始" /><input type="time" value={s.quiet.to} onChange={(e) => e.target.value && save({ quiet: { ...s.quiet, to: e.target.value } })} aria-label="結束" /></span>
        <label>用量警告門檻（%）<span className="row"><Num value={s.usageWarn[0]} min={1} max={99} onSave={(n) => save({ usageWarn: [n, s.usageWarn[1]] })} test="warn1" /><Num value={s.usageWarn[1]} min={1} max={99} onSave={(n) => save({ usageWarn: [s.usageWarn[0], n] })} test="warn2" /></span></label>
        <label>硬體資源警告門檻：CPU 持續 2 分鐘（%）／記憶體（%）／磁碟剩餘（GB）<span className="row"><Num value={s.resource.cpu} min={50} max={100} onSave={(n) => save({ resource: { ...s.resource, cpu: n } })} test="res-cpu" /><Num value={s.resource.mem} min={50} max={99} onSave={(n) => save({ resource: { ...s.resource, mem: n } })} test="res-mem" /><Num value={s.resource.diskGb} min={1} max={500} onSave={(n) => save({ resource: { ...s.resource, diskGb: n } })} test="res-disk" /></span><small>只會提醒，不會自動關閉任何格子。</small></label>
      </section>
      <section>
        <h2>備份與還原</h2>
        <small>包含所有設定、分頁與格子配置、快速指令與自訂造型，不含 SMTP 密碼。</small>
        <div className="actions left"><button onClick={() => void backup('export')}>匯出…</button><button onClick={() => void backup('import')}>匯入…</button></div>
        {msg && <p>{msg}</p>}
      </section>
      <section>
        <h2>關於</h2>
        <img className="photo" src={avatar} alt="阿財" />
        <p>PawDeck {version}（Beta）</p>
        <p><small>Copyright 2026 WesmartAI Co., Ltd.（可信智慧整合有限公司），以 Apache License 2.0 授權。</small></p>
        <p><small>PawDeck 是非官方工具，與 Anthropic 沒有隸屬或背書關係。Claude 與 Claude Code 是 Anthropic 的商標。</small></p>
        <p><small>設定檔：{snap.paths.config}<br />紀錄檔：{snap.paths.logs}</small></p>
        <div className="actions left"><button onClick={() => window.deck.openFolder('data')}>開啟設定資料夾</button><button onClick={() => window.deck.openFolder('logs')}>開啟紀錄資料夾</button><button onClick={() => setLegal(true)}>第三方授權</button></div>
      </section>
      {legal && <Modal title="第三方授權" onClose={() => setLegal(false)}><pre className="legal">{notices}</pre><div className="actions"><button onClick={() => setLegal(false)}>關閉</button></div></Modal>}
    </>
  )
}
