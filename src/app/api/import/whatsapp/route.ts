import { NextResponse } from 'next/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

export const runtime = 'nodejs'
export const maxDuration = 60

type ChatType = 'contact' | 'group' | 'channel'
type ParsedMsg = { author: string; text: string; at: string; self: boolean }

const SYSTEM_LINE = /^(messages and calls are end-to-end encrypted|you changed the subject|messages to this (chat|group)|security code changed|.*(added|removed|left|joined|created) (you |the group|this group)|.*<media omitted>|.*image omitted|.*video omitted|.*audio omitted|.*sticker omitted|.*document omitted)/i
const LINE_RE = /^[\[(]?(\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?)[)\]]?\s*[-–]\s*(.+?):\s*(.*)$/i

function parseDate(datePart: string, timePart: string): string {
  const bits = datePart.split(/[/.-]/).map(Number)
  let y = bits[0], m = bits[1], d = bits[2]
  if (bits[0] > 31) { y = bits[0]; m = bits[1]; d = bits[2] }
  else if (bits[2] > 31) { d = bits[0]; m = bits[1]; y = 2000 + bits[2] }
  else { d = bits[0]; m = bits[1]; y = 2000 + bits[2] }
  if (y < 100) y += 2000
  const tm = timePart.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i)
  let hh = tm ? Number(tm[1]) : 0
  const mm = tm ? Number(tm[2]) : 0
  const ss = tm && tm[3] ? Number(tm[3]) : 0
  if (tm?.[4]?.toLowerCase() === 'pm' && hh < 12) hh += 12
  if (tm?.[4]?.toLowerCase() === 'am' && hh === 12) hh = 0
  const iso = new Date(Date.UTC(y, (m || 1) - 1, d || 1, hh, mm, ss)).toISOString()
  return iso
}

function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  if (!digits) return ''
  if (digits.length === 10 && digits.startsWith('3')) return '92' + digits
  if (digits.length === 11 && digits.startsWith('0')) return '92' + digits.slice(1)
  return digits
}

function parseWhatsAppTxt(text: string, defaultPhone: string, chatName: string): ParsedMsg[] {
  const out: ParsedMsg[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || SYSTEM_LINE.test(line)) continue
    const m = line.match(LINE_RE)
    if (!m) continue
    const author = m[3].trim()
    const body = m[4].trim()
    if (!body) continue
    const self = Boolean(/^(you|me|admin|owner)$/i.test(author) || (chatName && author.toLowerCase() === chatName.toLowerCase()))
    out.push({ author, text: body, at: parseDate(m[1], m[2]), self })
  }
  // Fallback plain lines (e.g. pasted raw chat with no timestamps)
  if (!out.length) {
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim()
      if (!line || SYSTEM_LINE.test(line)) continue
      const m = line.match(/^(.+?):\s+(.+)$/)
      out.push({ author: m ? m[1].trim() : chatName || 'Imported', text: m ? m[2].trim() : line, at: new Date().toISOString(), self: m ? /^(you|me)$/i.test(m[1].trim()) : false })
    }
  }
  return out
}

export async function POST(req: Request) {
  try {
    const ctx = await requireRole('agent')
    const db = createAdminClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
    const contentType = req.headers.get('content-type') || ''
    let text = ''
    let chatType: ChatType = 'contact'
    let chatName = ''
    let defaultPhone = ''
    let jsonMessages: Array<{ author?: string; from?: string; text?: string; body?: string; at?: string; self?: boolean }> | null = null

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData()
      const file = form.get('file')
      text = typeof form.get('text') === 'string' ? String(form.get('text')) : ''
      chatType = (String(form.get('chatType') || 'contact') as ChatType)
      chatName = String(form.get('chatName') || '')
      defaultPhone = String(form.get('defaultPhone') || '')
      if (file && typeof file !== 'string') text = (await file.text()) || text
    } else {
      const body = await req.json()
      text = String(body.text || '')
      chatType = (body.chatType || 'contact') as ChatType
      chatName = String(body.chatName || '')
      defaultPhone = String(body.defaultPhone || '')
      if (Array.isArray(body.messages)) jsonMessages = body.messages
    }
    if (!['contact', 'group', 'channel'].includes(chatType)) chatType = 'contact'
    if (!text && !jsonMessages) return NextResponse.json({ error: 'Provide a WhatsApp chat export file or text.' }, { status: 400 })

    const parsed: ParsedMsg[] = jsonMessages
      ? jsonMessages.map((m) => ({
          author: String(m.author || m.from || chatName || 'Imported'),
          text: String(m.text || m.body || ''),
          at: m.at || new Date().toISOString(),
          self: Boolean(m.self),
        })).filter((m) => m.text)
      : parseWhatsAppTxt(text, defaultPhone, chatName)
    if (!parsed.length) return NextResponse.json({ error: 'No chat messages found in the upload.' }, { status: 400 })

    let phone = normalizePhone(defaultPhone || chatName)
    let name = chatName.trim() || phone || 'Imported Chat'
    if (chatType !== 'contact') {
      phone = `${chatType}:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || Date.now()}`
    } else if (!phone) {
      phone = `import:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
    }

    // Upsert contact
    const { data: existing } = await db.from('contacts').select('id').eq('account_id', ctx.accountId).eq('phone', phone).maybeSingle()
    let contactId = existing?.id as string | undefined
    if (!contactId) {
      const { data: created, error } = await db.from('contacts').insert({
        account_id: ctx.accountId, user_id: ctx.userId, phone, name,
      }).select('id').single()
      if (error) throw error
      contactId = created.id
    }

    // Upsert conversation (with chat_type contact/group/channel)
    const { data: existingConv } = await db.from('conversations').select('id').eq('account_id', ctx.accountId).eq('contact_id', contactId).maybeSingle()
    let conversationId = existingConv?.id as string | undefined
    const sorted = [...parsed].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    const last = sorted[sorted.length - 1]
    const convPayload: Record<string, unknown> = {
      chat_type: chatType,
      last_message_text: last.text.slice(0, 1000),
      last_message_at: last.at,
      last_inbound_at: last.self ? null : last.at,
      updated_at: new Date().toISOString(),
    }
    if (!conversationId) {
      const { data: created, error } = await db.from('conversations').insert({
        account_id: ctx.accountId, user_id: ctx.userId, contact_id: contactId,
        status: 'open', unread_count: 0, ...convPayload,
      }).select('id').single()
      if (error) throw error
      conversationId = created.id
    } else {
      const { error } = await db.from('conversations').update(convPayload).eq('id', conversationId)
      if (error) throw error
    }

    // Skip already-imported messages by (conversation, content, created_at)
    const { data: existingMsgs } = await db.from('messages')
      .select('content_text,created_at').eq('conversation_id', conversationId).limit(5000)
    const seen = new Set((existingMsgs || []).map((m) => `${m.content_text}|${m.created_at}`))
    const rows = sorted.filter((m) => !seen.has(`${chatType !== 'contact' && !m.self ? `[${m.author}] ` : ''}${m.text}|${m.at}`))
      .map((m) => ({
        conversation_id: conversationId,
        sender_type: m.self ? 'agent' : 'customer',
        content_type: 'text',
        content_text: chatType !== 'contact' && !m.self ? `[${m.author}] ${m.text}` : m.text,
        created_at: m.at,
        status: 'delivered',
        ai_generated: false,
      }))

    let inserted = 0
    for (let i = 0; i < rows.length; i += 200) {
      const { data, error } = await db.from('messages').insert(rows.slice(i, i + 200)).select('id')
      if (error) throw error
      inserted += data?.length || 0
    }
    return NextResponse.json({ ok: true, chatType, contactId, conversationId, parsed: parsed.length, imported: inserted })
  } catch (err) {
    return toErrorResponse(err)
  }
}
