/** 放進畫面前移除任何可執行或外連的內容 */
export function safeSvg(text: string): SVGSVGElement | null {
  const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement
  if (root.nodeName !== 'svg') return null
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (/^(script|foreignObject|iframe|image|use|a|style|animate.*|set)$/i.test(el.nodeName)) { el.remove(); continue }
    for (const a of [...el.attributes]) if (/^on/i.test(a.name) || /href$/i.test(a.name) || /url\s*\(\s*['"]?(?!#)/i.test(a.value)) el.removeAttribute(a.name)
  }
  return document.importNode(root, true) as unknown as SVGSVGElement
}
