import { Marked } from 'marked'
import nodemailer from 'nodemailer'
import sanitizeHtml from 'sanitize-html'
import { baseName, formatDuration } from '../shared/layout'
import type { SmtpConfig } from '../shared/types'

export type MailKind = '完成' | '待決議' | '久無動靜' | '異常結束'
export interface MailInfo {
  kind: MailKind
  tab: string
  note: string
  cwd: string
  start: number | null
  end: number | null
  /** 內文，agent 原文 Markdown */
  body: string
}
export interface Mail { subject: string; text: string; html: string }

const marked = new Marked({ gfm: true, breaks: true })
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// 原文中的 HTML 標籤是「文字」，照字面顯示：既不執行，也不會因消毒而消失
marked.use({ renderer: { html: ({ text }) => esc(text), image: ({ href, text }) => `<a href="${esc(href)}">${esc(text || href)}</a>` } })

const STYLE: Record<string, string> = {
  table: 'border-collapse:collapse;margin:12px 0', th: 'border:1px solid #ccc;padding:6px 10px;background:#f3f4f6;text-align:left',
  td: 'border:1px solid #ccc;padding:6px 10px;vertical-align:top',
  pre: 'background:#f6f8fa;border:1px solid #e1e4e8;border-radius:6px;padding:12px;white-space:pre-wrap;word-break:break-word',
  code: "font-family:Consolas,'Courier New',monospace;font-size:13px", blockquote: 'border-left:4px solid #ddd;margin:8px 0;padding:2px 12px;color:#555'
}

export function markdownToHtml(md: string): string {
  return sanitizeHtml(marked.parse(md, { async: false }), {
    allowedTags: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'ul', 'ol', 'li', 'strong', 'em', 'del', 'code', 'pre', 'blockquote', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    allowedAttributes: { a: ['href'], ol: ['start'], '*': ['style'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: { '*': (tagName, attribs) => {
      const { style: _drop, ...rest } = attribs
      return { tagName, attribs: STYLE[tagName] ? { ...rest, style: STYLE[tagName] } : rest }
    } }
  })
}

const oneLine = (s: string): string => s.replace(/[\r\n\t]+/g, ' ').trim()

export function subjectFor(i: Pick<MailInfo, 'kind' | 'tab' | 'note' | 'cwd'>): string {
  const folder = baseName(i.cwd)
  return `【${i.kind}】${oneLine(i.tab)}／${oneLine(i.note) || folder}（${folder}）`
}

const time = (t: number | null): string =>
  t === null ? '—' : new Date(t).toLocaleString('zh-TW', { hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function buildMail(i: MailInfo): Mail {
  const foot = [
    `分頁：${i.tab}`, `備註：${i.note || '（未填）'}`, `資料夾：${i.cwd}`,
    `本輪開始：${time(i.start)}　結束：${i.end === null ? '尚未結束' : time(i.end)}`,
    `耗時：${i.start === null ? '—' : formatDuration((i.end ?? Date.now()) - i.start)}`
  ]
  return {
    subject: subjectFor(i),
    text: `${i.body}\n\n-- \n${foot.join('\n')}\n`,
    html: `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"></head><body style="font-family:'Microsoft JhengHei','Segoe UI',sans-serif;font-size:15px;line-height:1.65;color:#1f2328">` +
      `<div>${markdownToHtml(i.body)}</div>` +
      `<div style="margin-top:28px;padding-top:10px;border-top:1px solid #ddd;color:#8a8f98;font-size:12px">${foot.map(esc).join('<br>')}</div></body></html>`
  }
}

/** 系統類通知信（用量、錯誤） */
export function buildNote(subject: string, md: string): Mail {
  return { subject: oneLine(subject), text: md, html: `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"></head><body style="font-family:'Microsoft JhengHei','Segoe UI',sans-serif;font-size:15px;line-height:1.65;color:#1f2328">${markdownToHtml(md)}</body></html>` }
}

export async function sendMail(smtp: SmtpConfig, password: string, mail: Mail): Promise<void> {
  const to = smtp.to.split(/[,，;；]/).map((s) => s.trim()).filter(Boolean)
  const from = smtp.from.trim() || smtp.user.trim()
  if (!smtp.host.trim() || !from || !to.length) throw new Error('SMTP 尚未設定完成（主機、寄件人、收件人）')
  if (smtp.user.trim() && !password) throw new Error('尚未輸入 SMTP 密碼')
  const transport = nodemailer.createTransport({
    host: smtp.host.trim(), port: smtp.port, secure: smtp.secure,
    // 有帳密時不允許以明文連線送出
    requireTLS: !smtp.secure && !!smtp.user.trim(),
    auth: smtp.user.trim() ? { user: smtp.user.trim(), pass: password } : undefined,
    connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 60000
  })
  try {
    await transport.sendMail({ from: { name: 'PawDeck', address: from }, to, ...mail, textEncoding: 'base64' })
  } finally {
    transport.close()
  }
}
