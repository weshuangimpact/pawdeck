import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

const MAX_ENTRY = 64 * 1024 * 1024

/** 唯讀的最小 zip 讀取器：只取出需要的項目，全部在記憶體中處理 */
export function readZip(path: string, want: (name: string) => boolean): Map<string, string> {
  const fd = openSync(path, 'r')
  try {
    const { size } = fstatSync(fd)
    const at = (pos: number, len: number): Buffer => { const b = Buffer.alloc(len); readSync(fd, b, 0, len, pos); return b }
    const tail = at(Math.max(0, size - 65557), Math.min(size, 65557))
    const e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
    if (e < 0) throw new Error('不是有效的 Office 檔（舊版 .doc/.xls/.ppt 或加密檔無法讀取）')
    const dir = at(tail.readUInt32LE(e + 16), tail.readUInt32LE(e + 12))
    const out = new Map<string, string>()
    for (let p = 0; p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50;) {
      const [nameLen, extraLen, commentLen] = [dir.readUInt16LE(p + 28), dir.readUInt16LE(p + 30), dir.readUInt16LE(p + 32)]
      const name = dir.toString('utf8', p + 46, p + 46 + nameLen)
      if (want(name)) {
        const [method, packed, offset] = [dir.readUInt16LE(p + 10), dir.readUInt32LE(p + 20), dir.readUInt32LE(p + 42)]
        if (packed > MAX_ENTRY) throw new Error('檔案內容過大')
        const local = at(offset, 30)
        const raw = at(offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28), packed)
        out.set(name, (method === 8 ? inflateRawSync(raw, { maxOutputLength: MAX_ENTRY }) : raw).toString('utf8'))
      }
      p += 46 + nameLen + extraLen + commentLen
    }
    return out
  } finally {
    closeSync(fd)
  }
}

const unesc = (s: string): string => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|quot|apos|amp));/gi, (_m, h?: string, d?: string, n?: string) =>
  h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(Number(d)) : { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[n!.toLowerCase()]!)
const attr = (tag: string, k: string): string => unesc(new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(tag)?.[1] ?? '')
const byNumber = (a: string, b: string): number => Number(/(\d+)\.xml/.exec(a)?.[1] ?? 0) - Number(/(\d+)\.xml/.exec(b)?.[1] ?? 0)

/** 依段落、表格取出 w: 或 a: 命名空間的文字 */
function paragraphs(xml: string): string {
  return xml
    .replace(/<(?:w:delText|w:instrText)[\s\S]*?<\/(?:w:delText|w:instrText)>/g, '')
    .replace(/<(?:w|a):t(?:\s[^>]*)?>([\s\S]*?)<\/(?:w|a):t>/g, (_m, t: string) => `\u0001${t}\u0002`)
    .replace(/<\/(?:w|a):p>\s*<\/(?:w|a):(?:tc|txBody)>\s*<\/(?:w|a):tc>/g, '\u0003').replace(/<\/(?:w|a):p>\s*<\/w:tc>/g, '\u0003')
    .replace(/<(?:w:tab|w:br|a:br)\s*\/>/g, '\u0001 \u0002').replace(/<\/(?:w|a):(?:p|tr)>/g, '\u0004')
    .replace(/<[^>]*>/g, '').replace(/(^|\u0002|\u0003|\u0004)[^\u0001\u0003\u0004]*/g, '$1')
    .replace(/\u0003/g, ' | ').replace(/\u0004/g, '\n').replace(/[\u0001\u0002]/g, '')
    .split('\n').map((l) => unesc(l).trim()).filter(Boolean).join('\n')
}

function xlsx(z: Map<string, string>): string {
  const shared = [...(z.get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => unesc([...m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')))
  const styles = z.get('xl/styles.xml') ?? ''
  const custom = new Set([...styles.matchAll(/<numFmt\s([^>]*)\/>/g)].filter((m) => /[ymd]/i.test(attr(m[1], 'formatCode').replace(/"[^"]*"|\[[^\]]*\]/g, ''))).map((m) => attr(m[1], 'numFmtId')))
  const isDate = [...(/<cellXfs[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? '').matchAll(/<xf\s([^>]*)>/g)]
    .map((m) => attr(m[1], 'numFmtId')).map((id) => custom.has(id) || (Number(id) >= 14 && Number(id) <= 17) || Number(id) === 22)
  const rels = new Map([...(z.get('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\s([^>]*)>/g)].map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target')]))
  return [...(z.get('xl/workbook.xml') ?? '').matchAll(/<sheet\s([^>]*)>/g)].map((m) => {
    const target = rels.get(attr(m[1], 'r:id')) ?? ''
    const xml = z.get(target.startsWith('/') ? target.slice(1) : `xl/${target}`) ?? ''
    const rows = [...xml.matchAll(/<row[\s>][\s\S]*?<\/row>/g)].map((r) => [...r[0].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((c) => {
      const v = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1]
      const t = attr(c[1], 't')
      let text = t === 's' ? shared[Number(v)] ?? '' : t === 'inlineStr' ? unesc([...(c[2] ?? '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')) : unesc(v ?? '')
      if (!t && text && isDate[Number(attr(c[1], 's') || 0)]) text = new Date(Math.round((Number(text) - 25569) * 86400000)).toISOString().slice(0, 10)
      return text ? `${attr(c[1], 'r')}=${text.replace(/\s*\n\s*/g, ' ')}` : ''
    }).filter(Boolean).join(' | ')).filter(Boolean)
    return `【工作表：${attr(m[1], 'name')}】\n${rows.join('\n')}`
  }).join('\n\n')
}

export function officeText(path: string): string {
  const ext = /\.(docx|xlsx|xlsm|pptx)$/i.exec(path)?.[1].toLowerCase()
  if (!ext) throw new Error('只支援 docx、xlsx、xlsm、pptx；其他檔案請用 Read')
  if (ext === 'docx') {
    const z = readZip(path, (n) => /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/.test(n))
    return [...z].sort(([a], [b]) => Number(b.includes('document')) - Number(a.includes('document')))
      .map(([n, x]) => { const t = paragraphs(x); return n === 'word/document.xml' ? t : t && `【${n.slice(5, -4)}】\n${t}` }).filter(Boolean).join('\n\n')
  }
  if (ext === 'pptx') {
    const z = readZip(path, (n) => /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(n))
    return [...z.keys()].sort((a, b) => Number(a.includes('notes')) - Number(b.includes('notes')) || byNumber(a, b))
      .map((n) => `【${n.includes('notes') ? '備忘稿' : '投影片'} ${/(\d+)\.xml/.exec(n)?.[1]}】\n${paragraphs(z.get(n)!)}`).join('\n\n')
  }
  return xlsx(readZip(path, (n) => /^xl\/(workbook|sharedStrings|styles)\.xml$|^xl\/_rels\/workbook\.xml\.rels$|^xl\/worksheets\/[^/]+\.xml$/.test(n)))
}
