/** 照片處理全在本機畫布完成，重新編碼時也去掉拍攝地點等附加資訊 */
export const MAX = 512
export type Crop = 'none' | 'circle' | 'round'
export interface Frame { x: number; y: number; w: number; h: number }

export async function loadPhoto(f: File): Promise<HTMLCanvasElement> {
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) throw new Error('只支援 png、jpg、webp')
  if (f.size > 25 * 1024 * 1024) throw new Error('圖片超過 25 MB')
  const b = await createImageBitmap(f), k = Math.min(1, MAX / Math.max(b.width, b.height))
  const c = canvas(Math.max(1, Math.round(b.width * k)), Math.max(1, Math.round(b.height * k)))
  c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height)
  return c
}
export function canvas(w: number, h: number): HTMLCanvasElement { const c = document.createElement('canvas'); c.width = w; c.height = h; return c }

/** 四周大多透明就視為已去背 */
export function isCutout(c: HTMLCanvasElement): boolean {
  const { width: w, height: h } = c, d = c.getContext('2d')!.getImageData(0, 0, w, h).data
  let clear = 0, n = 0
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { n++; if (d[(y * w + x) * 4 + 3] < 20) clear++ }
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { n++; if (d[(y * w + x) * 4 + 3] < 20) clear++ }
  return clear / n > .5
}

/** 從四邊往內清掉顏色相近的背景；只適合單純背景 */
export function clearBackground(src: HTMLCanvasElement, tolerance: number): HTMLCanvasElement {
  const { width: w, height: h } = src, out = canvas(w, h), g = out.getContext('2d')!
  g.drawImage(src, 0, 0)
  const im = g.getImageData(0, 0, w, h), d = im.data, seen = new Uint8Array(w * h), stack: number[] = [], limit = tolerance * tolerance * 3
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x)
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1)
  for (const p of stack) seen[p] = 1
  while (stack.length) {
    const p = stack.pop()!, x = p % w, i = p * 4
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
      if (q < 0 || q >= w * h || seen[q]) continue
      const j = q * 4, dist = (d[i] - d[j]) ** 2 + (d[i + 1] - d[j + 1]) ** 2 + (d[i + 2] - d[j + 2]) ** 2
      if (dist < limit) { seen[q] = 1; stack.push(q) }
    }
  }
  for (let p = 0; p < w * h; p++) if (seen[p]) d[p * 4 + 3] = 0
  g.putImageData(im, 0, 0)
  return out
}

export function render(src: HTMLCanvasElement, frame: Frame | null, crop: Crop): string {
  const f = frame ?? { x: 0, y: 0, w: src.width, h: src.height }
  let { x, y, w, h } = f
  if (crop === 'circle') { const s = Math.min(w, h); x += (w - s) / 2; y += (h - s) / 2; w = h = s }
  const c = canvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))), g = c.getContext('2d')!
  if (crop !== 'none') { g.beginPath(); if (crop === 'circle') g.arc(c.width / 2, c.height / 2, c.width / 2, 0, 7); else g.roundRect(0, 0, c.width, c.height, Math.min(c.width, c.height) * .18); g.clip() }
  g.drawImage(src, x, y, w, h, 0, 0, c.width, c.height)
  return c.toDataURL('image/png')
}
