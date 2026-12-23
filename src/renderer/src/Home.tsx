import { useEffect, useState } from 'react'
import { baseName, formatDuration, shortPath } from '../../shared/layout'
import { mailState, steps, type StepState } from '../../shared/ready'
import { COLORS, STATUS_TEXT, type Notice, type SlotStatus, type Snapshot, type UsageWindow } from '../../shared/types'
import { NewAgent } from './NewAgent'
import { ICON } from './Panel'
import { CapacityHint, HomeResources, SlotResource, useResources } from './Resources'
import { TerminalView } from './TerminalView'
import { useAct, useNow } from './ui'

interface Props {
  snap: Snapshot; visible: boolean; stopped: number
  onJump: (tab: string, slot: string) => void; onSlot: (slot: string) => void; onNewTab: () => void
  onSettings: (section: string) => void; onMessages: () => void; onRefresh: (s: Snapshot) => void
}
const when = (t: number): string => new Date(t).toLocaleString('zh-TW', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

function Step({ id, state, title, urgent, children, actions }: { id: string; state: StepState; title: string; urgent?: boolean; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className={`step${urgent ? ' urgent' : ''}`} data-step={id} data-state={state}>
      <i className={state === 'done' ? 'tick' : state === 'need' ? 'todo' : ''}>{state === 'done' ? '✔ 已完成' : state === 'need' ? '需要處理' : '查詢中…'}</i>
      <strong>{title}</strong><span className="info">{children}</span><span className="do">{actions}</span>
    </div>
  )
}

/** 開始使用：四個步驟，全部完成後收合成一行 */
function Start({ snap, onSettings }: Pick<Props, 'snap' | 'onSettings'>) {
  const act = useAct()
  const s = snap.settings, st = steps(snap), login = snap.login
  const [open, setOpen] = useState(false)
  const [root, setRoot] = useState<string | null>(null)
  const [rootError, setRootError] = useState('')
  const [mailMsg, setMailMsg] = useState('')
  const need = Object.values(st).includes('need')
  const logging = login.status !== 'stopped' && login.generation > 0
  if (!need && !open && !logging) {
    return <section className="ready" data-test="ready">
      {st.account === 'checking' ? <span>確認登入狀態中…</span> : <><b>✔ 一切就緒</b><small>帳號、工作根目錄、hooks 與 Email 都設定好了</small></>}
      <span className="grow" /><button onClick={() => setOpen(true)} data-test="ready-open">展開</button>
    </section>
  }
  const editing = root ?? (s.workRoot ? null : 'C:\\projects')
  const saveRoot = async (): Promise<void> => {
    const r = await act({ type: 'setWorkRoot', path: editing ?? '' }, true)
    if (r && 'error' in r) setRootError(r.error)
    else { setRoot(null); setRootError('') }
  }
  const test = async (): Promise<void> => {
    setMailMsg('寄送中…')
    const r = await act({ type: 'sendTestMail' }, true)
    setMailMsg(r && 'error' in r ? `寄送失敗：${r.error}` : `已寄到 ${s.smtp.to}`)
  }
  const mail = mailState(s, snap.hasSmtpPassword)
  const h = snap.hooks
  return (
    <section data-test="start">
      <h2>開始使用<span className="grow" />{!need && <button onClick={() => setOpen(false)}>收合</button>}</h2>
      <Step id="account" state={st.account} title="Claude 帳號" urgent={st.account === 'need'} actions={<>
        {st.account === 'need' && <button className="primary" disabled={login.alive} onClick={() => void act({ type: 'startLogin' })} data-test="login">登入</button>}
        {st.account === 'done' && <button disabled={login.alive} onClick={() => void act({ type: 'startLogin' })} data-test="login">切換帳號</button>}
        <button onClick={() => void act({ type: 'refreshAuth' })}>重新整理</button>
      </>}>
        {snap.auth.loggedIn ? `${snap.auth.email ?? '（未提供 email）'}　方案：${snap.auth.plan ?? '不明'}` : snap.auth.error ?? (snap.auth.checked ? '尚未登入。按「登入」後在瀏覽器完成，PawDeck 不會經手你的帳號密碼。' : '正在詢問 Claude Code…')}
      </Step>
      {logging && <div className="loginbox" data-test="loginbox">
        <header><b>官方登入流程</b><small>{login.alive ? '請在瀏覽器完成，完成後這裡會自動關閉' : '流程已結束，但仍未登入'}</small><span className="grow" /><button onClick={() => void act({ type: 'stopLogin' })}>關閉</button></header>
        <TerminalView key={`login:${login.generation}`} id="login" visible permission={false} look={s.look} />
      </div>}
      <Step id="root" state={st.root} title="工作根目錄" actions={editing === null
        ? <button onClick={() => setRoot(s.workRoot)} data-test="root-change">變更</button>
        : <>
            <button onClick={() => void window.deck.pickFolder(editing).then((p) => { if (p) { setRoot(p); setRootError('') } })}>瀏覽…</button>
            <button className="primary" onClick={() => void saveRoot()} data-test="root-save">使用這個資料夾</button>
            {s.workRoot && <button onClick={() => { setRoot(null); setRootError('') }}>取消</button>}
          </>}>
        {editing === null ? s.workRoot : <input value={editing} aria-label="工作根目錄" onChange={(e) => { setRoot(e.target.value); setRootError('') }} data-test="root-input" />}
        {rootError ? <span className="error"> {rootError}</span> : editing !== null && <small> 新任務的資料夾會建在這裡</small>}
      </Step>
      <Step id="hooks" state={st.hooks} title="Hooks 與 status line" actions={!h.installed && <button className="primary" onClick={() => void act({ type: 'installHooks' })} data-test="home-hooks">{h.partial ? '修復' : '安裝'}</button>}>
        {h.installed ? '已安裝' : h.partial ? `被改動：${h.issues.join('；')}` : h.error ?? '未安裝。裝了才知道每格是在工作、等你回覆，還是等待授權'}
        {!h.installed && <small> 會寫入 {h.path}，保留原本的設定並先備份</small>}
      </Step>
      <Step id="mail" state={st.mail} title="Email 通知" actions={mail === 'skipped'
        ? <button onClick={() => void act({ type: 'saveSettings', patch: { emailEnabled: true } })} data-test="mail-want">我要設定 Email</button>
        : <>
            <button className={mail === 'none' || mail === 'password' ? 'primary' : ''} onClick={() => onSettings('mail')} data-test="mail-settings">前往設定</button>
            {mail !== 'none' && mail !== 'password' && <button className={mail === 'untested' ? 'primary' : ''} onClick={() => void test()} data-test="home-mail-test">寄測試信</button>}
            {mail !== 'ok' && <button onClick={() => void act({ type: 'saveSettings', patch: { emailEnabled: false } })} data-test="mail-skip">我不需要 Email</button>}
          </>}>
        {{ skipped: '已標記為不需要（Email 通知已關閉）', none: '未設定', password: '缺少 SMTP 密碼，請到設定重新輸入；在那之前不會寄出任何信', untested: '已設定，未測試', ok: `測試成功（上次成功：${when(s.mailOkAt)}）` }[mail]} {mailMsg && <small>{mailMsg}</small>}
      </Step>
    </section>
  )
}

function Usage({ snap, now }: { snap: Snapshot; now: number }) {
  const [warm, hot] = snap.settings.usageWarn
  const live = (w: UsageWindow | null): UsageWindow | null => (w && w.resetsAt > now ? w : null)
  const five = live(snap.usage.five_hour), week = live(snap.usage.seven_day)
  const row = (label: string, w: UsageWindow | null): React.JSX.Element => <div className="meter">
    <span>{label}</span>
    <div className={w && w.percent >= hot ? 'hot' : w && w.percent >= warm ? 'warm' : ''} role="meter" aria-label={label} aria-valuenow={w ? Math.round(w.percent) : 0}><i style={{ width: `${Math.min(100, w?.percent ?? 0)}%` }} /></div>
    <span>{w ? `${Math.round(w.percent)}%，${when(w.resetsAt)} 重置` : '尚無資料'}</span>
  </div>
  return <section data-test="home-usage"><h2>Claude 用量</h2>
    {five || week ? <>{row('5 小時', five)}{row('本週', week)}<small>資料時間 {when(Math.max(five?.at ?? 0, week?.at ?? 0))}</small></> : <small>尚無用量資料</small>}
  </section>
}

const ORDER: SlotStatus[] = ['permission', 'waiting', 'silent', 'working', 'idle', 'ended', 'stopped', 'empty']

export function Home({ snap, visible, stopped, onJump, onSlot, onNewTab, onSettings, onMessages, onRefresh }: Props) {
  const act = useAct()
  const now = useNow(visible)
  const [adding, setAdding] = useState<'new' | 'existing' | null>(null)
  const [sort, setSort] = useState<'status' | 'cpu' | 'mem'>('status')
  const res = useResources()
  const [notes, setNotes] = useState<Notice[]>([])
  useEffect(() => { const off = window.deck.onNotices(setNotes); void window.deck.notices().then(setNotes); return off }, [])
  // 最後動靜時間平常只隨狀態變化送來，首頁在畫面上時才定期取一次
  useEffect(() => {
    if (!visible) return
    const pull = (): void => void window.deck.snapshot().then(onRefresh)
    pull()
    const t = setInterval(pull, 5000)
    return () => clearInterval(t)
  }, [visible, onRefresh])

  const agents = snap.tabs.flatMap((t) => t.slots.flatMap((s) => (s.agent ? [{ t, s, a: s.agent, rt: snap.runtime[s.id] }] : [])))
    .sort((x, y) => (sort === 'status' ? 0 : (res?.slots[y.s.id]?.[sort] ?? -1) - (res?.slots[x.s.id]?.[sort] ?? -1)) || ORDER.indexOf(x.rt.status) - ORDER.indexOf(y.rt.status))
  const detail = (rt: (typeof agents)[number]['rt']): string =>
    rt.status === 'stopped' ? '' : rt.status === 'working' && rt.turnStart ? `本輪 ${formatDuration(now - rt.turnStart)}` : `最後動靜 ${formatDuration(now - rt.lastActivity)}前`
  const recent = async (cwd: string, note: string, resume: boolean): Promise<void> => {
    const r = await act({ type: 'openRecent', cwd, note, resume })
    if (r && 'ok' in r && r.ok && r.id) onSlot(r.id)
  }
  return (
    <div className="home" data-test="home">
      <Start snap={snap} onSettings={onSettings} />
      <Usage snap={snap} now={now} />
      <HomeResources />
      <section data-test="overview">
        <h2>所有 agent<span className="grow" />{agents.length > 1 && <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="排序" data-test="card-sort"><option value="status">待處理優先</option><option value="cpu">依 CPU</option><option value="mem">依記憶體</option></select>}{stopped > 0 && <button onClick={() => void act({ type: 'continueAll' })}>全部續接（{stopped}）</button>}</h2>
        {agents.length ? <div className="cards">{agents.map(({ t, s, a, rt }) => (
          <button key={s.id} className={`card st-${rt.status}`} style={{ borderLeftColor: COLORS[a.color] ?? COLORS[0] }} data-card={s.id} data-status={rt.status} onClick={() => onJump(t.id, s.id)}>
            <b>{t.name}／{a.note || baseName(a.cwd)}</b><small title={a.cwd}>{shortPath(a.cwd)}</small>
            <span className="status"><i className="lamp" />{STATUS_TEXT[rt.status]}　<small>{detail(rt)}</small></span>
            {rt.alive && <SlotResource id={s.id} />}
          </button>))}</div> : <small>還沒有任何 agent，用下面的按鈕開始。</small>}
      </section>
      <section>
        <h2>開始工作</h2>
        <div className="begin">
          <button className="primary" onClick={() => setAdding('new')} data-test="begin-new">新任務<small>在工作根目錄建資料夾，開在新分頁</small></button>
          <button onClick={() => setAdding('existing')} data-test="begin-existing">開啟既有資料夾<small>開在新分頁</small></button>
          <button onClick={onNewTab} data-test="begin-tab">新分頁（{snap.settings.defaultSlots} 格）<small>空白分頁</small></button>
        </div>
        <CapacityHint explain />
      </section>
      <section data-test="recent">
        <h2>最近的專案</h2>
        {snap.recent.map((p) => (
          <div className="recentrow" key={p.cwd} data-recent={p.cwd}>
            <div><b>{p.note || baseName(p.cwd)}</b><small title={p.cwd}>{p.cwd}</small><span title={p.text}>{p.text}</span></div>
            <time>{when(p.at)}</time>
            <button className="primary" title="claude --continue" onClick={() => void recent(p.cwd, p.note, true)}>續接</button>
            <button onClick={() => void recent(p.cwd, p.note, false)}>重新開始</button>
          </div>))}
        {!snap.recent.length && <small>{snap.settings.activityLog ? 'agent 做完一輪後會列在這裡。' : '活動紀錄已關閉，不會更新最近的專案。可在「設定 → 一般」開啟。'}</small>}
      </section>
      <section data-test="home-notices">
        <h2>最近通知<span className="grow" /><button onClick={onMessages} data-test="notices-all">全部</button></h2>
        {notes.slice(0, 5).map((n) => {
          const t = snap.tabs.find((x) => x.slots.some((s) => s.id === n.slot))
          return <button key={n.id} className="homenote" onClick={() => { if (!t) return onMessages(); window.deck.markNotices([n.id]); onJump(t.id, n.slot!) }}>
            <i title={ICON[n.type][1]}>{ICON[n.type][0]}</i><span title={n.text}><b>{n.source || '系統'}</b>　{n.text}</span><time>{when(n.at)}</time>
          </button>
        })}
        {!notes.length && <small>沒有訊息</small>}
      </section>
      {adding && <NewAgent index={agents.length} settings={snap.settings} start={adding} onClose={() => setAdding(null)} onDone={onSlot} />}
    </div>
  )
}
