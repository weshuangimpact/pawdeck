type Handler = (data: string, seq: number) => void
const handlers = new Map<string, Handler>()
window.deck.onPtyData((id, data, seq) => {
  const h = handlers.get(id)
  if (h) h(data, seq)
  else window.deck.ack(id, data.length) // 尚未掛載：內容由主程序保留，掛載時重播
})
export function listen(id: string, h: Handler): () => void {
  handlers.set(id, h)
  return () => { if (handlers.get(id) === h) handlers.delete(id) }
}
