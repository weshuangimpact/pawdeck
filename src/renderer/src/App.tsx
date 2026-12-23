import { useCallback, useEffect, useRef, useState } from 'react'
import { baseName, columnsFor } from '../../shared/layout'
import { STATUS_TEXT, type Action, type ActionResult, type ConfirmNeeded, type Snapshot, type TabConfig } from '../../shared/types'
import { Pet } from './pet/Pet'
import { PetFace } from './pet/CustomPets'
import { matchShortcut } from '../../shared/keys'
import type { PetDraft } from '../../shared/petTemplate'
import { Panel, type PanelTab } from './Panel'
import { UsageBar } from './UsageBar'
import { SettingsView, Num } from './SettingsView'
import { Home } from './Home'
import { needsHome } from '../../shared/ready'
import { Slot } from './Slot'
import { isLight, shortcuts, terminals } from './TerminalView'
import { ResourceBar } from './Resources'
import { ActContext, Editable, Modal, SnapContext, type Act } from './ui'

const pendingOf = (t: TabConfig, s: Snapshot) => t.slots.filter((x) => ['permission', 'waiting'].includes(s.runtime[x.id]?.status))

function badgeImage(n: number, urgent: boolean): string {
  const c = document.createElement('canvas')
  c.width = c.height = 32
  const g = c.getContext('2d')!
  g.fillStyle = urgent ? '#f08a24' : '#23a36d'
  g.beginPath(); g.arc(16, 16, 16, 0, 7); g.fill()
  g.fillStyle = '#fff'
  g.font = `bold ${n > 9 ? 17 : 22}px Segoe UI`
  g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(n > 99 ? '99' : String(n), 16, 17)
  return c.toDataURL()
}

type View = 'home' | 'settings' | 'tab'

export function App() {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [chosen, setView] = useState<View | null>(null)
  /** 使用者還沒碰過畫面時，才可以依登入結果換頁 */
  const touched = useRef(false)
  const [zoom, setZoom] = useState<Record<string, string | null>>({})
  const [flash, setFlash] = useState('')
  const [panel, setPanel] = useState<PanelTab | null>(null)
  const [custom, setCustom] = useState<PetDraft | null>(null)
  const [toast, setToast] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; tab?: string } | null>(null)
  const [ask, setAsk] = useState<{ need: ConfirmNeeded; answer: (yes: boolean) => void } | null>(null)
  const [aspect, setAspect] = useState(innerWidth / innerHeight)
  const drag = useRef('')
  const [visible, setVisible] = useState(true)
  const lastFocus = useRef('')

  useEffect(() => {
    void window.deck.snapshot().then((s) => setSnap((cur) => cur ?? s))
    const off = window.deck.onSnapshot(setSnap)
    const offVisible = window.deck.onVisible(setVisible)
    // 記住最後操作的格子，關閉問答面板時把焦點還回去
    const fi = (e: FocusEvent): void => { const id = (e.target as HTMLElement).closest?.<HTMLElement>('.slot')?.dataset.slot; if (id) lastFocus.current = id }
    document.addEventListener('focusin', fi)
    const rs = (): void => setAspect(innerWidth / innerHeight)
    addEventListener('resize', rs)
    return () => { off(); offVisible(); document.removeEventListener('focusin', fi); removeEventListener('resize', rs) }
  }, [])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 8000); return () => clearTimeout(t) }, [toast])

  // 啟動時：有事情沒設定好或沒有分頁 → 首頁；否則回到上次的分頁
  useEffect(() => { if (snap && chosen === null) setView(needsHome(snap) ? 'home' : 'tab') }, [snap, chosen])
  const authKnown = !!snap && (snap.auth.checked || !!snap.auth.error)
  useEffect(() => { if (authKnown && !snap!.auth.loggedIn && !touched.current) setView('home') }, [authKnown])
  useEffect(() => {
    const h = (): void => { touched.current = true }
    addEventListener('pointerdown', h, true); addEventListener('keydown', h, true)
    return () => { removeEventListener('pointerdown', h, true); removeEventListener('keydown', h, true) }
  }, [])
  // 最後一個分頁關掉 → 回首頁
  const tabCount = snap?.tabs.length ?? -1, lastCount = useRef(-1)
  useEffect(() => { if (tabCount === 0 && lastCount.current > 0) setView('home'); lastCount.current = tabCount }, [tabCount])

  const act = useCallback<Act>(async (first: Action, quiet) => {
    let a = first
    for (;;) {
      const r: ActionResult = await window.deck.action(a)
      if ('confirm' in r) {
        const yes = await new Promise<boolean>((answer) => setAsk({ need: r, answer }))
        setAsk(null)
        if (!yes) return null
        a = { ...a, ...(r.kind === 'shared' ? { allowShared: true } : { force: true }) } as Action
        continue
      }
      if (!r.ok && !quiet) setToast(r.error)
      return r
    }
  }, [])

  const select = useCallback((tab: string) => { setView('tab'); void act({ type: 'selectTab', tab }) }, [act])
  const jump = (tab: string, slot: string): void => {
    select(tab)
    setZoom((z) => (z[tab] && z[tab] !== slot ? { ...z, [tab]: null } : z))
    setFlash(slot)
    setTimeout(() => terminals.get(slot)?.focus(), 120)
    setTimeout(() => setFlash(''), 1500)
  }

  // 快捷鍵
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {})
  useEffect(() => { const h = (e: KeyboardEvent): void => keyHandler.current(e); addEventListener('keydown', h); return () => removeEventListener('keydown', h) }, [])
  const look = snap?.settings.look
  useEffect(() => {
    if (!look) return
    const apply = (): void => { document.documentElement.dataset.theme = isLight(look.theme) ? 'light' : 'dark'; document.documentElement.dataset.contrast = String(look.contrast); document.documentElement.style.setProperty('--border', `${look.border}px`) }
    apply()
    const mq = matchMedia('(prefers-color-scheme: light)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [look])
  const current = snap?.settings.pet.current
  useEffect(() => { if (current) void window.deck.loadPet().then((p) => setCustom(p.custom ?? null)) }, [current])
  const jumpRef = useRef<(t: string, s: string) => void>(() => {})
  useEffect(() => window.deck.onJump((t, s) => jumpRef.current(t, s)), [])

  useEffect(() => {
    const h = (): void => openSettings('hooks'), home = (): void => setView('home')
    addEventListener('open-hooks', h)
    addEventListener('open-home', home)
    return () => { removeEventListener('open-hooks', h); removeEventListener('open-home', home) }
  }, [])

  const openSettings = (id: string): void => { setView('settings'); setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: id === 'mail' ? 'start' : 'center' }), 80) }
  const pending = snap ? snap.tabs.flatMap((t) => pendingOf(t, snap).map((s) => ({ t, s, st: snap.runtime[s.id].status }))) : []
  pending.sort((a, b) => Number(b.st === 'permission') - Number(a.st === 'permission'))
  const urgent = pending.some((p) => p.st === 'permission')
  const unread = snap?.unread ?? 0
  useEffect(() => { window.deck.badge(unread ? badgeImage(unread, urgent) : null, unread) }, [unread, urgent])

  if (!snap || !chosen) return null
  const view: View = chosen === 'tab' && !snap.tabs.length ? 'home' : chosen
  const petName = custom?.pet.name ?? '阿財'
  const closePanel = (): void => { setPanel(null); setTimeout(() => terminals.get(lastFocus.current)?.focus(), 60) }
  const openPanel = async (tab: PanelTab): Promise<void> => {
    if (tab === 'ask') {
      if (snap.helper.status === 'stopped' || !snap.helper.alive) {
        const r = await act({ type: 'startHelper' })
        if (!r || 'error' in r) return
      }
      setTimeout(() => terminals.get('helper')?.focus(), 250)
    }
    setPanel(tab)
  }
  /** 有未讀先看訊息，否則直接提問 */
  const greet = (): void => { if (!panel) void openPanel(snap.unread ? 'messages' : 'ask') }
  const newTab = (): void => { setView('tab'); void act({ type: 'addTab' }) }
  /** 動作完成後跳到那一格（快照可能還沒更新，直接向主程式要） */
  const goSlot = async (slot: string): Promise<void> => {
    const s = await window.deck.snapshot(), t = s.tabs.find((x) => x.slots.some((y) => y.id === slot))
    setSnap(s)
    if (t) jump(t.id, slot)
  }
  jumpRef.current = jump
  shortcuts.map = snap.settings.shortcuts
  keyHandler.current = (e) => {
    if (ask) return
    const m = matchShortcut(snap.settings.shortcuts, e)
    if (!m) return
    e.preventDefault()
    const i = snap.tabs.findIndex((t) => t.id === snap.activeTab), n = snap.tabs.length, tab = snap.tabs[i] as TabConfig | undefined
    if (m.id === 'newTab') newTab()
    else if (m.id === 'home') setView('home')
    else if (m.id === 'nextTab' || m.id === 'prevTab') { if (tab) select(view === 'home' ? tab.id : snap.tabs[(i + (m.id === 'nextTab' ? 1 : n - 1)) % n].id) }
    else if (m.id === 'tabN') { const t = snap.tabs[m.n - 1]; if (t) select(t.id) }
    else if (m.id === 'slotN') { const s = tab?.slots[m.n - 1]; if (tab && s) jump(tab.id, s.id) }
    else if (m.id === 'zoom') { const id = lastFocus.current; if (view === 'tab' && tab?.slots.some((s) => s.id === id)) setZoom((z) => ({ ...z, [tab.id]: z[tab.id] === id ? null : id })) }
    else if (m.id === 'ask') { if (panel === 'ask') closePanel(); else void openPanel('ask') }
    else if (m.id === 'nextPending' && pending.length) { const k = pending.findIndex((p) => p.s.id === lastFocus.current); const p = pending[(k + 1) % pending.length]; jump(p.t.id, p.s.id) }
  }
  const active = snap.tabs.find((t) => t.id === snap.activeTab)
  const stopped = snap.tabs.flatMap((t) => t.slots).filter((s) => snap.runtime[s.id]?.status === 'stopped').length

  return (
    <SnapContext.Provider value={snap}><ActContext.Provider value={act}>
      <nav className="tabs" onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, tab: (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab }) }}>
        <button className={`gear home-tab${view === 'home' ? ' on' : ''}`} title={`首頁${snap.settings.shortcuts.home ? `（${snap.settings.shortcuts.home}）` : ''}`} aria-label="首頁" data-test="home-tab" onClick={() => setView('home')}>
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"><path d="M3 11.5 12 4l9 7.5M5.5 9.8V20h13V9.8M10 20v-6h4v6" /></svg>
        </button>
        <button className={`gear settings-tab${view === 'settings' ? ' on' : ''}`} title="設定" onClick={() => setView('settings')}>⚙</button>
        {snap.tabs.map((t, i) => {
          const p = pendingOf(t, snap)
          const perm = p.some((s) => snap.runtime[s.id].status === 'permission')
          return (
            <div key={t.id} data-tab={t.id} draggable className={`tab${view === 'tab' && t.id === active?.id ? ' on' : ''}${perm ? ' perm' : ''}`}
              onClick={() => { if (view !== 'tab' || t.id !== active?.id) select(t.id) }}
              onDragStart={(e) => { drag.current = t.id; e.dataTransfer.effectAllowed = 'move' }}
              onDragOver={(e) => { if (drag.current) e.preventDefault() }}
              onDrop={(e) => { e.preventDefault(); if (drag.current && drag.current !== t.id) void act({ type: 'moveTab', tab: drag.current, to: i }); drag.current = '' }}
              onDragEnd={() => { drag.current = '' }}>
              <Editable double value={t.name} onSave={(name) => void act({ type: 'renameTab', tab: t.id, name })} />
              {p.length > 0 && <b className="count">{p.length}</b>}
              <button title="關閉分頁" onClick={(e) => { e.stopPropagation(); void act({ type: 'closeTab', tab: t.id }) }}>✕</button>
            </div>
          )
        })}
        <button className="plus" title={`新分頁（${snap.settings.shortcuts.newTab}）`} onClick={newTab}>＋</button>
        <span className="grow" />
        {view === 'tab' && active && <span className="tools">
          格數 <Num value={active.slots.length} min={1} max={16} onSave={(n) => void act({ type: 'resizeTab', tab: active.id, count: n })} test="tabSlots" key={`${active.id}-${active.slots.length}-${ask ? 1 : 0}`} />
          欄數 <Num value={active.cols} min={0} max={16} onSave={(n) => void act({ type: 'setTabCols', tab: active.id, cols: n })} test="tabCols" />
          {stopped > 0 && <button className="primary" onClick={() => void act({ type: 'continueAll' })}>全部續接（{stopped}）</button>}
        </span>}
        <button className={`helperbtn${panel ? ' on' : ''}`} title="訊息與提問" onClick={() => (panel ? closePanel() : greet())} data-test="ask">問{petName}{!snap.settings.pet.show && snap.unread > 0 && <b className="petbadge">{snap.unread > 99 ? '99+' : snap.unread}</b>}</button>
      </nav>
      <div className="pending">
        <span>待處理</span>
        {pending.map(({ t, s, st }) => (
          <button key={s.id} className={`chip ${st}`} data-pending={s.id} onClick={() => jump(t.id, s.id)}><i className="lamp" />{t.name}／{s.agent?.note || baseName(s.agent?.cwd ?? '')}　{STATUS_TEXT[st]}</button>
        ))}
        {!pending.length && <em>目前沒有需要你處理的格子</em>}
        {view !== 'home' && !snap.hooks.installed && <button className="chip error" onClick={() => dispatchEvent(new Event('open-hooks'))}>{snap.hooks.partial ? 'hooks 被改動，狀態可能不準' : 'hooks 未安裝，無法偵測狀態'}</button>}
        {snap.errors.map((e) => <button key={e.id} className="chip error" title="點此關閉" onClick={() => void act({ type: 'dismissError', id: e.id })}>⚠ {e.text}　✕</button>)}
        <span className="grow" /><UsageBar snap={snap} /><ResourceBar />
      </div>
      {snap.recovery && <div className="recovery" data-test="recovery">
        <b>{snap.recovery.reason}，當時有 {snap.recovery.slots.length} 格在執行</b>
        {snap.recovery.slots.map((id) => { const t = snap.tabs.find((x) => x.slots.some((s) => s.id === id)), a = t?.slots.find((s) => s.id === id)?.agent
          return t && a && <button key={id} disabled={snap.runtime[id]?.status !== 'stopped'} onClick={() => { jump(t.id, id); void act({ type: 'continueSlot', slot: id }) }}>{t.name}／{a.note || baseName(a.cwd)}：{snap.runtime[id]?.status === 'stopped' ? '以 --continue 續接' : '已啟動'}</button> })}
        <span className="grow" /><button title="關閉" onClick={() => void act({ type: 'dismissRecovery' })}>✕</button>
      </div>}
      <main>
        <div className="stage">
        {snap.tabs.map((t) => {
          const shown = view === 'tab' && t.id === active?.id
          const z = t.slots.some((s) => s.id === zoom[t.id]) ? zoom[t.id] : null
          const cols = z ? 1 : columnsFor(t.slots.length, t.cols, aspect)
          return (
            <div key={t.id} className="grid" data-grid={t.id} style={{ display: shown ? 'grid' : 'none', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: 'minmax(0, 1fr)' }}>
              {t.slots.map((s, i) => (
                <Slot key={s.id} slot={s} index={i} rt={snap.runtime[s.id]} settings={snap.settings} visible={shown} zoomed={z === s.id} hidden={!!z && z !== s.id} flash={flash === s.id}
                  onZoom={() => setZoom((m) => ({ ...m, [t.id]: z === s.id ? null : s.id }))} />
              ))}
            </div>
          )
        })}
        {view === 'settings' && <SettingsView snap={snap} />}
        {view === 'home' && <Home snap={snap} visible={visible} stopped={stopped} onJump={jump} onSlot={(s) => void goSlot(s)} onNewTab={newTab} onSettings={openSettings} onMessages={() => void openPanel('messages')} onRefresh={setSnap} />}
        </div>
        <Panel snap={snap} tab={panel} name={petName} avatar={<PetFace draft={custom} size={34} className="avatar" />} onTab={(t) => void openPanel(t)} onClose={closePanel} onJump={jump} />
      </main>
      {menu && <div className="menuwrap" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null) }}>
        <div className="menu" style={{ left: menu.x, top: menu.y }}>
          {menu.tab && [4, 6, 8, 9, 12, 16].map((n) => <button key={n} onClick={() => void act({ type: 'resizeTab', tab: menu.tab!, count: n })}>改為 {n} 格</button>)}
          {menu.tab && <button onClick={() => void act({ type: 'closeTab', tab: menu.tab! })}>關閉分頁</button>}
          <button disabled={!snap.canReopenTab} onClick={() => { setView('tab'); void act({ type: 'reopenTab' }) }}>重新開啟已關閉的分頁</button>
        </div>
      </div>}
      <Pet snap={snap} view={view} askOpen={panel !== null} visible={visible} onAsk={greet} />
      {ask && <Modal title={ask.need.kind === 'shared' ? '這個資料夾已經有 agent 在執行' : '會中斷還在使用的格子'} onClose={() => ask.answer(false)}>
        <p>{ask.need.kind === 'shared' ? '兩個 agent 共用同一資料夾可能互相覆蓋檔案，且 --continue 會接錯對話。' : '繼續的話，以下格子會被關閉或重新啟動：'}</p>
        <ul>{ask.need.confirm.map((c) => <li key={c.name}>{c.name}（{c.status}）</li>)}</ul>
        <div className="actions"><button autoFocus onClick={() => ask.answer(false)} data-test="ask-no">取消</button><button className="danger" onClick={() => ask.answer(true)} data-test="ask-yes">{ask.need.kind === 'shared' ? '仍要共用' : '確定'}</button></div>
      </Modal>}
      {toast && <div className="toast" onClick={() => setToast('')}>{toast}</div>}
    </ActContext.Provider></SnapContext.Provider>
  )
}
