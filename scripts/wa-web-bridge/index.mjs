/**
 * Optional WhatsApp Web (QR) companion bridge for wacrm.
 * Cloud API cannot read groups, channels or chats outside the business number;
 * this bridge links a WhatsApp account via QR and mirrors all chats
 * (1:1, groups, channels/newsletters), contacts and messages into Supabase.
 *
 * Run on a always-on machine (local PC, VPS, Render/Railway worker) — NOT Vercel:
 *   npm install
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... ACCOUNT_ID=... USER_ID=... npm start
 * Scan the QR printed in the terminal with WhatsApp → Linked devices.
 * Auth state is saved in ./auth so restarts do not require re-scanning.
 */
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } from '@whiskeysockets/baileys'
import QRCode from 'qrcode'
import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const ACCOUNT_ID = process.env.ACCOUNT_ID
const USER_ID = process.env.USER_ID
if (!SUPABASE_URL || !SERVICE_KEY || !ACCOUNT_ID || !USER_ID) {
  console.error('Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ACCOUNT_ID, USER_ID')
  process.exit(1)
}
const db = createClient(SUPABASE_URL, SERVICE_KEY)
const CHAT_TYPE = (jid) => jid.endsWith('@g.us') ? 'group' : jid.endsWith('@newsletter') ? 'channel' : 'contact'
const cleanPhone = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '')

async function upsertChat(jid, name, chatType) {
  const phone = chatType === 'contact' ? (cleanPhone(jid) || jid) : `${chatType}:${jid}`
  let { data: contact } = await db.from('contacts').select('id').eq('account_id', ACCOUNT_ID).eq('phone', phone).maybeSingle()
  if (!contact) {
    const r = await db.from('contacts').insert({ account_id: ACCOUNT_ID, user_id: USER_ID, phone, name: name || phone }).select('id').single()
    if (r.error) throw r.error
    contact = r.data
  } else if (name && name !== contact.name) {
    await db.from('contacts').update({ name }).eq('id', contact.id)
  }
  let { data: conv } = await db.from('conversations').select('id').eq('account_id', ACCOUNT_ID).eq('contact_id', contact.id).maybeSingle()
  if (!conv) {
    const r = await db.from('conversations').insert({
      account_id: ACCOUNT_ID, user_id: USER_ID, contact_id: contact.id,
      status: 'open', unread_count: 0, chat_type: chatType,
    }).select('id').single()
    if (r.error) throw r.error
    conv = r.data
  } else {
    await db.from('conversations').update({ chat_type: chatType }).eq('id', conv.id)
  }
  return { contactId: contact.id, conversationId: conv.id }
}

async function storeMessage(msg, jid, chatName) {
  if (!msg?.message || !msg.key?.id) return
  const chatType = CHAT_TYPE(jid)
  const { conversationId } = await upsertChat(jid, chatName, chatType)
  const { data: dup } = await db.from('messages').select('id').eq('message_id', msg.key.id).limit(1)
  if (dup?.length) return
  const inner = msg.message
  let text = inner.conversation || inner.extendedTextMessage?.text || inner.imageMessage?.caption || inner.videoMessage?.caption || ''
  if (!text && (inner.imageMessage || inner.videoMessage || inner.audioMessage || inner.documentMessage)) text = '[Media]'
  if (!text) return
  const participant = msg.key.participant ? `@${msg.key.participant.split('@')[0]}` : ''
  const prefix = chatType !== 'contact' ? `[${participant || chatName || 'Member'}] ` : ''
  const body = prefix + text
  const at = msg.messageTimestamp ? new Date(Number(msg.messageTimestamp) * 1000).toISOString() : new Date().toISOString()
  const { error } = await db.from('messages').insert({
    conversation_id: conversationId,
    sender_type: msg.key.fromMe ? 'agent' : 'customer',
    content_type: 'text',
    content_text: body,
    message_id: msg.key.id,
    created_at: at,
    status: 'delivered',
  })
  if (!error) {
    await db.from('conversations').update({
      last_message_text: body.slice(0, 1000),
      last_message_at: at,
      ...(msg.key.fromMe ? {} : { last_inbound_at: at }),
    }).eq('id', conversationId)
  }
}

async function syncHistory(sock) {
  const { chats } = await sock.fetchAllChats({ includeArchived: true })
  console.log(`[bridge] found ${chats.length} chats (contacts, groups, channels)`)
  for (const c of chats) {
    const jid = c.id
    const name = c.name || c.subject || cleanPhone(jid)
    const type = CHAT_TYPE(jid)
    const { conversationId } = await upsertChat(jid, name, type)
    const { data: msgs } = await sock.fetchMessagesFromWA(jid, 200, null, false)
    const list = Array.isArray(msgs) ? msgs : Object.values(msgs || {})
    for (const m of list) {
      if (m?.message) await storeMessage(m, jid, name)
    }
    if (list.length) {
      const last = list[list.length - 1]
      const body = last?.message?.conversation || last?.message?.extendedTextMessage?.text || ''
      if (body) await db.from('conversations').update({ last_message_text: body.slice(0, 1000) }).eq('id', conversationId)
    }
  }
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth')
  const { version } = await fetchLatestBaileysVersion()
  const sock = makeWASocket({ version, auth: state, printQRInTerminal: false, browser: ['wacrm', 'Chrome', '1.0'] })
  sock.ev.on('creds.update', saveCreds)
  sock.ev.on('connection.update', async ({ connection, qr, lastDisconnect }) => {
    if (qr) console.log('\nScan this QR in WhatsApp → Linked devices:\n' + await QRCode.toString(qr, { type: 'terminal', small: true }))
    if (connection === 'open') {
      console.log('[bridge] connected — syncing all contacts, groups, channels and messages')
      await syncHistory(sock).catch((e) => console.error('[bridge] history sync error', e))
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode
      if (code === DisconnectReason.loggedOut) console.log('[bridge] logged out; delete ./auth and rescan')
      else setTimeout(start, 3000)
    }
  })
  sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const m of messages) {
      const jid = m.key.remoteJid
      if (!jid) continue
      const name = m.key.fromMe ? '' : (m.pushName || jid)
      await storeMessage(m, jid, name).catch((e) => console.error('[bridge] store error', e.message))
    }
  })
}
start()
