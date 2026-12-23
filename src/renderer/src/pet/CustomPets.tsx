import { useEffect, useMemo, useRef, useState } from 'react'
import type { PetDraft } from '../../../shared/petTemplate'
import type { Settings } from '../../../shared/types'
import { Modal, useAct } from '../ui'
import { CustomBody } from './custom'
import { clearBackground, isCutout, loadPhoto, render, type Crop, type Frame } from './photo'
import avatar from './avatar.svg'

/** 自訂造型的靜態預覽，也用在面板頭像 */
export function PetFace({ draft, size, className }: { draft: PetDraft | null; size: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!draft || !ref.current) return
    const el = ref.current, b = new CustomBody(draft, el)
    b.draw('sit', 0, 0, size)
    el.replaceChildren(b.el)
  }, [draft, size])
  return draft ? <div ref={ref} className={`petface ${className ?? ''}`} style={{ width: size, height: size }} /> : <img src={avatar} alt="阿財" className={className} style={{ width: size, height: size }} />
}

export function CustomPets({ settings }: { settings: Settings }) {
  const act = useAct()
  const [pets, setPets] = useState<PetDraft[]>([])
  const [what, setWhat] = useState('')
  const [name, setName] = useState('阿財')
  const [source, setSource] = useState<HTMLCanvasElement | null>(null)
  const [cutout, setCutout] = useState(false)
  const [crop, setCrop] = useState<Crop>('none')
  const [auto, setAuto] = useState(false)
  const [tolerance, setTolerance] = useState(14)
  const [frame, setFrame] = useState<Frame | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<PetDraft | null>(null)
  const [review, setReview] = useState<PetDraft | null>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const reload = (): void => { void window.deck.listPets().then(setPets) }
  useEffect(reload, [settings.pet.current])

  const cleaned = useMemo(() => (source && auto ? clearBackground(source, tolerance) : source), [source, auto, tolerance])
  const image = useMemo(() => (cleaned ? render(cleaned, frame, crop) : null), [cleaned, frame, crop])
  const whole = useMemo(() => cleaned?.toDataURL('image/png') ?? '', [cleaned])

  const pick = async (f: File | undefined): Promise<void> => {
    if (!f) return
    try {
      const c = await loadPhoto(f), cut = isCutout(c)
      setSource(c); setCutout(cut); setAuto(false); setFrame(null); setCrop(cut ? 'none' : 'round'); setError('')
    } catch (e) { setError((e as Error).message) }
  }
  const generate = async (fresh = false): Promise<void> => {
    setBusy(true)
    setError('')
    const r = await window.deck.generatePet({ what, name, image, fresh })
    setBusy(false)
    if (r.draft) setDraft(r.draft)
    else setError(r.error ?? '無法產生')
  }
  const apply = async (): Promise<void> => {
    const r = await window.deck.applyPet(draft!.pet.id)
    if ('error' in r) setError(r.error)
    setDraft(null)
    reload()
  }
  const use = (id: string): void => { void act({ type: 'saveSettings', patch: { pet: { ...settings.pet, current: id } } }) }
  const at = (e: React.PointerEvent): { x: number; y: number } => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * source!.width, y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) * source!.height }
  }

  return (
    <div className="custompets">
      <h3>造型</h3>
      <div className="petlist">
        <div className={settings.pet.current === 'acai' ? 'on' : ''}><PetFace draft={null} size={64} /><b>阿財</b><button onClick={() => use('acai')} data-test="pet-reset">{settings.pet.current === 'acai' ? '使用中' : '還原為阿財'}</button></div>
        {pets.map((p) => (
          <div key={p.pet.id} className={settings.pet.current === p.pet.id ? 'on' : ''}>
            <PetFace draft={p} size={64} /><b>{p.pet.name}</b><small>{p.pet.what || '（未填）'}</small>
            <button disabled={settings.pet.current === p.pet.id} onClick={() => use(p.pet.id)}>{settings.pet.current === p.pet.id ? '使用中' : '使用'}</button>
            <button onClick={() => setReview(p)}>說明</button>
            <button onClick={() => void window.deck.removePet(p.pet.id).then(reload)}>刪除</button>
          </div>
        ))}
      </div>
      <h3>自訂造型</h3>
      <small>自訂造型是「整張圖依動作模板移動」，照片裡的手腳不會各自動作；只有內建的阿財有分部位的動畫。照片只存在這台電腦，不會傳給任何人或模型。</small>
      <label>這是什麼（動作依這段文字決定，最多 30 字）<input value={what} maxLength={30} onChange={(e) => setWhat(e.target.value)} placeholder="例：大象、章魚、掃地機、一朵雲" data-test="pet-what" /></label>
      <label>名字<input value={name} maxLength={12} onChange={(e) => setName(e.target.value)} data-test="pet-name" /></label>
      <div className="actions left">
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} data-test="pet-file" />
        <button onClick={() => file.current?.click()}>上傳照片（選填）</button>
        {source && <button onClick={() => { setSource(null); setFrame(null) }}>移除照片</button>}
      </div>
      {source && <div className="photoedit">
        <div className="photoframe" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = at(e) }} onPointerUp={() => { drag.current = null }}
          onPointerMove={(e) => { if (!drag.current) return; const p = at(e), s = drag.current; const f = { x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) }; if (f.w > 12 && f.h > 12) setFrame(f) }}>
          <img src={whole} draggable={false} alt="原圖" />
          {frame && <i style={{ left: `${(frame.x / source.width) * 100}%`, top: `${(frame.y / source.height) * 100}%`, width: `${(frame.w / source.width) * 100}%`, height: `${(frame.h / source.height) * 100}%` }} />}
        </div>
        <div>
          <small>{cutout ? '這張圖已經去背，會直接使用。' : '在圖上拖曳可框選範圍。'}</small>
          <select value={crop} onChange={(e) => setCrop(e.target.value as Crop)}><option value="none">不裁形狀</option><option value="circle">圓形</option><option value="round">圓角</option></select>
          {!cutout && <label className="check"><input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); if (e.target.checked) setCrop('none') }} />自動去背（適合單純背景）</label>}
          {auto && <input type="range" min={4} max={50} value={tolerance} onChange={(e) => setTolerance(Number(e.target.value))} aria-label="去背強度" />}
          {frame && <button onClick={() => setFrame(null)}>取消框選</button>}
          {image && <img className="result" src={image} alt="裁切結果" />}
        </div>
      </div>}
      {error && <p className="error">{error}</p>}
      <div className="actions left"><button className="primary" disabled={busy} onClick={() => void generate()} data-test="pet-generate">{busy ? '產生中，約需半分鐘…' : '套用'}</button></div>
      {draft && <Modal title="套用結果" onClose={busy ? undefined : () => setDraft(null)}>
        <div className="explain"><PetFace draft={draft} size={120} /><p data-test="pet-explain">{draft.pet.explanation}</p></div>
        <div className="actions">
          <button disabled={busy} onClick={() => setDraft(null)} data-test="pet-cancel">取消（回到原本的造型）</button>
          <button disabled={busy} onClick={() => void generate(true)} data-test="pet-again">{busy ? '產生中…' : '重新產生'}</button>
          <button className="primary" disabled={busy} onClick={() => void apply()} data-test="pet-apply">套用</button>
        </div>
      </Modal>}
      {review && <Modal title={review.pet.name} onClose={() => setReview(null)}><div className="explain"><PetFace draft={review} size={120} /><p>{review.pet.explanation}</p></div><div className="actions"><button onClick={() => setReview(null)}>關閉</button></div></Modal>}
    </div>
  )
}
