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
