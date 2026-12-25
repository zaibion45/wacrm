/**
 * Live WhatsApp Web ↔ wacrm bridge (bypasses Meta's 5258005 app block).
 * - Mirrors real incoming WhatsApp messages to Supabase in real time
 * - Forwards them (signed) to wa-webhook-proxy so the bilingual AI replies
 * - Delivers AI replies back to WhatsApp via the linked device
 */
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } from '@whiskeysockets/baileys'
import QRCode from 'qrcode'
import { createClient } from '@supabase/supabase-js'
import crypto from 'node:crypto'
import ws from 'ws'
import http from 'node:http'
import fs from 'node:fs'

const SUPABASE_URL = 'https://jmlbhejcsykcpbgvxplv.supabase.co'
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const ACCOUNT_ID = '73c591cb-feca-4a46-aa36-a7a3e7c316fe'
const USER_ID = 'ae09560b-8dc4-4943-a6ad-bf7353545091'
const APP_SECRET = process.env.META_APP_SECRET
const PROXY_URL = 'https://jmlbhejcsykcpbgvxplv.supabase.co/functions/v1/wa-webhook-proxy'
const QR_PNG = '/home/user/wa-bridge-qr.png'
const STARTED_AT = new Date().toISOString()

if (!SERVICE_KEY || !APP_SECRET) { console.error('[bridge] missing SUPABASE_SERVICE_ROLE_KEY or META_APP_SECRET'); process.exit(1) }
const db = createClient(SUPABASE_URL, SERVICE_KEY, { realtime: { transport: ws } })
const CHAT_TYPE = (jid) => String(jid || '').endsWith('@g.us') ? 'group' : String(jid || '').endsWith('@newsletter') ? 'channel' : 'contact'
const cleanPhone = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let sock = null
let bridgeState = 'starting'
let connectedAt = null
let inboundCount = 0
let deliveredCount = 0
let lastError = ''

// Publish the rotating QR + live counters to Supabase so the wacrm web portal
// (hosted on Vercel) can display an always-fresh, auto-refreshing QR.
let publishing = false
let pendingQr = false
async function publishState(includeQr = false) {
  if (includeQr) pendingQr = true
  if (publishing) return
  publishing = true
  try {
    const withQr = includeQr || pendingQr
    pendingQr = false
    const patch = {
      id: 1,
      state: bridgeState,
      connected_at: connectedAt,
      updated_at: new Date().toISOString(),
      inbound_count: inboundCount,
      delivered_count: deliveredCount,
      last_error: lastError || null,
    }
    if (withQr) {
      try {
        patch.qr_data = 'data:image/png;base64,' + fs.readFileSync(QR_PNG).toString('base64')
      } catch { /* QR file not written yet */ }
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const { error } = await db.from('wa_bridge_pairing').upsert(patch, { onConflict: 'id' })
      if (!error) return
      console.error('[bridge] publishState error', error.message)
      await sleep(500 * (attempt + 1))
    }
    if (withQr) pendingQr = true
  } finally { publishing = false }
}

// Live QR + status page so a scanning phone always sees the current (rotating) QR.
http.createServer((req, res) => {
  if (req.url?.startsWith('/qr.png')) {
    try {
      const buf = fs.readFileSync(QR_PNG)
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
      res.end(buf)
    } catch { res.writeHead(404); res.end('no qr yet') }
    return
  }
  if (req.url?.startsWith('/status')) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ state: bridgeState, connectedAt, inboundCount, deliveredCount, lastError }))
    return
  }
  const html = `<!doctype html><html><head><meta http-equiv="refresh" content="3"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>WhatsApp CRM Bridge</title><style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font:16px system-ui,-apple-system,sans-serif}
  .card{background:#1e293b;border:1px solid #334155;border-radius:18px;padding:30px;max-width:400px;width:90%;text-align:center;box-shadow:0 20px 50px #0006}
  h1{font-size:20px;margin:0 0 8px}p{color:#94a3b8;margin:6px 0;font-size:14px}
  img{width:280px;height:280px;background:#fff;border-radius:12px;padding:10px;box-sizing:border-box}
  .ok{color:#34d399;font-weight:600}.bad{color:#fbbf24}
  </style></head><body><div class="card">
  <h1>WhatsApp → CRM Live Bridge</h1>
  <p>Scan this QR in <b>WhatsApp → Linked devices → Link a device</b><br>(using the phone that has your business WhatsApp).</p>
  ${bridgeState === 'connected'
    ? `<p class="ok">✓ Connected — messages are syncing live (${inboundCount} inbound, ${deliveredCount} replies delivered)</p>`
    : `<img src="/qr.png?t=${Date.now()}" alt="WhatsApp QR"><p class="bad">Waiting for scan… QR refreshes automatically</p>`}
  ${lastError ? `<p>${lastError}</p>` : ''}
  </div></body></html>`
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(html)
}).listen(8787, '0.0.0.0', () => console.log('[bridge] QR page on :8787'))

async function upsertChat(jid, name, chatType) {
  const phone = chatType === 'contact' ? (cleanPhone(jid) || jid) : `${chatType}:${jid}`
  let { data: contact } = await db.from('contacts').select('id,name').eq('account_id', ACCOUNT_ID).eq('phone', phone).maybeSingle()
  if (!contact) {
    const r = await db.from('contacts').insert({ account_id: ACCOUNT_ID, user_id: USER_ID, phone, name: name || phone }).select('id,name').single()
    if (r.error) throw r.error
    contact = r.data
  } else if (name && (!contact.name || name !== contact.name)) {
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
  return { conversationId: conv.id }
}

async function storeMessage(msg, jid, chatName) {
  if (!msg?.message || !msg.key?.id) return null
  const chatType = CHAT_TYPE(jid)
  const { conversationId } = await upsertChat(jid, chatName, chatType)
  const { data: dup } = await db.from('messages').select('id').eq('message_id', msg.key.id).limit(1)
  if (dup?.length) return null
  const inner = msg.message
  let text = inner.conversation || inner.extendedTextMessage?.text || inner.imageMessage?.caption || inner.videoMessage?.caption || ''
  if (!text && (inner.imageMessage || inner.videoMessage || inner.audioMessage || inner.documentMessage)) text = '[Media]'
  if (!text) return null
  const participant = msg.key.participant ? `@${msg.key.participant.split('@')[0]}` : ''
  const body = chatType !== 'contact' ? `[${participant || chatName || 'Member'}] ${text}` : text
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
  if (error) { console.error('[bridge] insert error', error.message); return null }
  await db.from('conversations').update({
    last_message_text: body.slice(0, 1000),
    last_message_at: at,
    ...(msg.key.fromMe ? {} : { last_inbound_at: at, unread_count: 1 }),
  }).eq('id', conversationId)
  return { conversationId, body, at }
}

function signedForward(phone, msgId, body, timestampSec) {
  const payload = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{
      id: '882352268284299',
      changes: [{
        field: 'messages',
        value: {
          messaging_product: 'whatsapp',
          metadata: { display_phone_number: '3028117949', phone_number_id: '943836305478108' },
          contacts: [{ profile: { name: 'WhatsApp' }, wa_id: phone }],
          messages: [{
            from: phone,
            id: msgId,
            timestamp: String(timestampSec || Math.floor(Date.now() / 1000)),
            type: 'text',
            text: { body },
          }],
        },
      }],
    }],
  })
  const sig = 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(payload, 'utf8').digest('hex')
  fetch(PROXY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig },
    body: payload,
  }).then(async (r) => console.log(`[bridge] proxy ${phone} ${msgId.slice(0, 16)} -> HTTP ${r.status}`))
    .catch((e) => console.error('[bridge] proxy error', e.message))
}

// Baileys v6 delivers history via the `messaging-history.set` event rather
// than `fetchAllChats`. Import the most recent chats/groups/channels + messages
// into the same CRM tables so historical conversations are visible in the inbox.
async function syncHistorySet({ chats = [], messages = [] }) {
  const recentChats = chats
    .slice()
    .sort((a, b) => Number(b.lastMessageTimestamp || 0) - Number(a.lastMessageTimestamp || 0))
    .slice(0, 150)
  for (const c of recentChats) {
    if (!c?.id) continue
    try {
      await upsertChat(c.id, c.name || c.subject || cleanPhone(c.id), CHAT_TYPE(c.id))
    } catch (e) { console.error('[bridge] history chat error', e.message) }
  }
  const recentMsgs = messages
    .slice()
    .sort((a, b) => Number(b.messageTimestamp || 0) - Number(a.messageTimestamp || 0))
    .slice(0, 500)
    .reverse()
  let stored = 0
  for (const m of recentMsgs) {
    if (!m?.message || !m.key?.remoteJid) continue
    try {
      if (await storeMessage(m, m.key.remoteJid, m.pushName || cleanPhone(m.key.remoteJid))) stored++
    } catch (e) { console.error('[bridge] history msg error', e.message) }
  }
  console.log(`[bridge] history sync: ${recentChats.length} chats, ${stored} new messages`)
}

const sentFailed = new Set()
async function deliverFailedBotReplies(sock) {
  const { data: rows, error } = await db.from('messages')
    .select('id,conversation_id,content_text,created_at')
    .eq('sender_type', 'bot').eq('status', 'failed').eq('content_type', 'text')
    .gte('created_at', STARTED_AT).order('created_at', { ascending: true }).limit(20)
  if (error || !rows?.length) return
  for (const row of rows) {
    if (sentFailed.has(row.id)) continue
    sentFailed.add(row.id)
    const { data: conv } = await db.from('conversations')
      .select('contact:contacts(phone)')
      .eq('id', row.conversation_id).maybeSingle()
    const phone = conv?.contact?.phone
    if (!phone || !/^\d+$/.test(phone)) continue
    try {
      const res = await sock.sendMessage(`${phone}@s.whatsapp.net`, { text: row.content_text })
      await db.from('messages').update({ status: 'sent', message_id: res?.key?.id || row.id }).eq('id', row.id)
      deliveredCount++
      console.log(`[bridge] DELIVERED reply to ${phone} (${row.content_text.slice(0, 60).replace(/\n/g, ' ')})`)
    } catch (e) {
      sentFailed.delete(row.id)
      console.error('[bridge] send reply failed', phone, e.message)
    }
  }
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth-live')
  const { version } = await fetchLatestBaileysVersion()
  sock = makeWASocket({
    version,
    auth: state,
    printQRInTerminal: false,
    browser: ['wacrm', 'Chrome', '1.0'],
    shouldSyncHistoryMessage: () => true,
  })
  sock.ev.on('creds.update', saveCreds)
  sock.ev.on('connection.update', async ({ connection, qr, lastDisconnect }) => {
    if (qr) {
      await QRCode.toFile(QR_PNG, qr, { width: 420, margin: 2 }).catch(() => {})
      console.log('\n[bridge] QR saved to ' + QR_PNG + '\n' + await QRCode.toString(qr, { type: 'terminal', small: true }))
      console.log('[bridge] WAQR_READY')
      await publishState(true)
    }
    if (connection === 'open') {
      bridgeState = 'connected'
      connectedAt = new Date().toISOString()
      console.log('[bridge] CONNECTED — live mirror active')
      await publishState(true)
    }
    if (connection === 'close') {
      bridgeState = 'waiting'
      const code = lastDisconnect?.error?.output?.statusCode
      lastError = `Disconnected (${code})`
      console.log('[bridge] closed', code)
      await publishState(true)
      if (code !== DisconnectReason.loggedOut) setTimeout(start, 3000)
    }
  })
  sock.ev.on('messaging-history.set', async (payload) => {
    await syncHistorySet(payload).catch((e) => console.error('[bridge] history error', e.message))
  })
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const m of messages) {
      const jid = m.key?.remoteJid
      if (!jid || m.key.fromMe || CHAT_TYPE(jid) !== 'contact') continue
      try {
        const saved = await storeMessage(m, jid, m.pushName || cleanPhone(jid))
        if (saved && saved.body && !saved.body.startsWith('[Media]')) {
          inboundCount++
          console.log(`[bridge] INBOUND ${cleanPhone(jid)}: ${saved.body.slice(0, 100).replace(/\n/g, ' ')}`)
          signedForward(cleanPhone(jid), m.key.id, saved.body, m.messageTimestamp)
        }
      } catch (e) { console.error('[bridge] upsert error', e.message) }
    }
  })
  setInterval(() => deliverFailedBotReplies(sock).catch(() => {}), 3000)
  setInterval(() => publishState().catch(() => {}), 8000)
}
start()
