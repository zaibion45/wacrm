# WhatsApp Web → wacrm bridge (optional)

Meta Cloud API only streams 1:1 service conversations for the registered business number.
It **cannot** see your groups, channels, or other WhatsApp chats. This companion bridge
uses a QR-linked WhatsApp Web session (Baileys) to mirror **all** chats, groups, channels
and contacts into the same Supabase database as the Cloud API CRM.

## Run (persistent machine, not Vercel serverless)
```bash
cd scripts/wa-web-bridge
npm install
SUPABASE_URL=https://jmlbhejcsykcpbgvxplv.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
ACCOUNT_ID=73c591cb-feca-4a46-aa36-a7a3e7c316fe \
USER_ID=ae09560b-8dc4-4943-a6ad-bf7353545091 \
npm start
```
Scan the QR shown in the terminal with WhatsApp → Linked devices. Session is kept in `./auth`.

Groups and channels appear in the inbox with `group` / `channel` badges (`conversations.chat_type`).
Alternatively, export any chat from WhatsApp (Export chat → Without media) and upload the `.txt`
or `.json` in the CRM's **Import Chats** page (`/import`) — no QR needed.

## Live QR pairing in the CRM portal (`live.mjs`)

When Meta's Cloud API is restricted (e.g. `5258005`), run `live.mjs` instead of `index.mjs`
on a persistent machine. It publishes the rotating Baileys QR and live sync counters to the
`wa_bridge_pairing` table; the CRM portal (**Dashboard** and **Settings → WhatsApp**) shows an
auto-refreshing QR card backed by `GET /api/whatsapp/bridge-qr`, so the user can pair without
a stale static QR. It also forwards real inbound 1:1 messages (signed) to `wa-webhook-proxy`
and delivers its AI replies back through the linked device.

```bash
SUPABASE_URL=https://jmlbhejcsykcpbgvxplv.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service-role-key> \
META_APP_SECRET=<meta-app-secret> \
node live.mjs
```

`wa_bridge_pairing` is RLS-protected (no public policies); only the authenticated API route
reads it via the service-role key.
