import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadPetPack } from '../../src/main/petPack'
import { officeText } from '../../src/main/office'
import { Brain, type World } from '../../src/renderer/src/pet/brain'

let seed = 1
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
const world = (width: number, height: number, focus = -1): World => {
  const slots = [0, 1, 2, 3].map((i) => ({ left: (i % 2) * width / 2 + 6, right: (i % 2 + 1) * width / 2 - 6, top: 80 + Math.floor(i / 2) * (height - 80) / 2, bottom: 80 + Math.floor(i / 2 + 1) * (height - 80) / 2 - 6 }))
  const terms = slots.map((s) => ({ ...s, top: s.top + 28 }))
  return { width, height, w: 91, h: 78, avoid: terms.filter((_, i) => i === focus), text: terms.filter((_, i) => i !== focus), surfaces: [{ x1: 0, x2: width, y: height }, { x1: 0, x2: width, y: 116 }, { x1: 0, x2: width, y: 108 }, ...slots.slice(2).map((s) => ({ x1: s.left, x2: s.right, y: s.top + 28 }))] }
}

describe('阿財', () => {
  it('10,000 步隨機移動＋縮放：永遠在視窗內，也不踏進操作中的格子', () => {
    let w = world(1500, 900), focus = -1; const b = new Brain(w, rnd); b.energy = 'lively'
    let travelled = 0, px = b.x, resizes = 0
    for (let i = 0; i < 10000; i++) {
      if (rnd() < .02) { resizes++; focus = Math.floor(rnd() * 5) - 1; w = world(640 + rnd() * 1900, 420 + rnd() * 1000, focus); b.setWorld(w) }
      const r = rnd()
      if (r < .004) b.setGoal({ key: `g${i}`, x: rnd() * 4000 - 1000, y: rnd() * 3000 - 1000, action: 'wag', bubble: 'x', hold: 1000 })
      else if (r < .006) b.throwBall(); else if (r < .008) b.nest(); else if (r < .012) b.avoidPointer(b.x + 10, b.y)
      else if (r < .02) { b.drag(rnd() * 5000 - 1000, rnd() * 5000 - 1000); expect(b.x).toBeLessThanOrEqual(w.width - 45.5); b.drop() }
      const was = b.clear(b.x, b.y)
      b.step(16 + rnd() * 400)
      expect(b.x - 45.5).toBeGreaterThanOrEqual(-1e-6); expect(b.x + 45.5).toBeLessThanOrEqual(w.width + 1e-6); expect(b.y - 78).toBeGreaterThanOrEqual(-1e-6); expect(b.y).toBeLessThanOrEqual(w.height + 1e-6)
      if (was) expect(b.clear(b.x, b.y)).toBe(true)
      if (b.ball) { expect(b.ball.x).toBeLessThanOrEqual(w.width); expect(b.ball.y).toBeLessThanOrEqual(w.height) }
      travelled += Math.abs(b.x - px); px = b.x
    }
    expect(resizes).toBeGreaterThan(100); expect(travelled).toBeGreaterThan(5000)
  })
  it('目標：跑到定點、顯示泡泡、期滿放下；專心模式不移動只顯示泡泡', () => {
    const b = new Brain(world(1500, 900), rnd)
    b.setGoal({ key: 'a', x: 300, y: 108, action: 'wag', bubble: '影片 做完了', hold: 1000 }); expect(b.bubble).toBe('')
    for (let i = 0; i < 400 && b.bubble === ''; i++) b.step(33)
    expect(b).toMatchObject({ x: 300, y: 108, action: 'wag', bubble: '影片 做完了' }); for (let i = 0; i < 40; i++) b.step(33); expect(b.goalKey).toBe('')
    b.still = true; const x = b.x; b.setGoal({ key: 'b', x: 900, y: 900, action: 'bark', bubble: '等你', hold: 0 }); for (let i = 0; i < 50; i++) b.step(33); expect(b).toMatchObject({ x, bubble: '等你' })
  })
  it('造型包：首次放入內建、不覆蓋使用者自訂、壞掉退回內建', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ad-pet-')), 'acai'), errs: string[] = []
    expect(loadPetPack(dir, (e) => errs.push(e)).svg).toContain('<svg'); expect(errs).toEqual([])
    const f = join(dir, 'pet.json'); writeFileSync(f, JSON.stringify({ name: 'x', viewBox: [1, 1], actions: { sit: { ms: 0, frames: ['a.png'] } } })); writeFileSync(join(dir, 'a.png'), 'z')
    expect(loadPetPack(dir, (e) => errs.push(e)).images['a.png']).toMatch(/^data:image\/png/); expect(readFileSync(f, 'utf8')).toContain('"x"')
    writeFileSync(f, '{'); expect(loadPetPack(dir, (e) => errs.push(e)).def.actions!.walk).toBeTruthy(); expect(errs).toHaveLength(1)
  })
})
describe('Office 文字抽取', () => it('docx／xlsx／pptx', () => {
  const t = (f: string) => officeText(join('tests/fixtures', f))
  expect(t('a.docx')).toContain('合約總價為新台幣 1,250,000 元整。'); expect(t('a.docx')).toContain('設備 | 300000')
  expect(t('a.xlsx')).toContain('【工作表：報價】'); expect(t('a.xlsx')).toMatch(/A2=影片製作 \| B2=120000 \| C2=2026-12-31/)
  expect(t('a.pptx')).toContain('專案 & 簡報'); expect(() => t('../../package.json')).toThrow()
}))
