'use client'

import { useState, type FormEvent } from 'react'
import { Upload } from 'lucide-react'

type ChatType = 'contact' | 'group' | 'channel'

export default function ImportChatsPage() {
  const [chatType, setChatType] = useState<ChatType>('contact')
  const [chatName, setChatName] = useState('')
  const [defaultPhone, setDefaultPhone] = useState('')
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null); setResult(null)
    try {
      const form = new FormData()
      if (file) form.append('file', file)
      form.append('text', text)
      form.append('chatType', chatType)
      form.append('chatName', chatName)
      form.append('defaultPhone', defaultPhone)
      const res = await fetch('/api/import/whatsapp', { method: 'POST', body: form })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || `Import failed (${res.status})`)
      setResult(`Imported ${json.imported} of ${json.parsed} messages into a ${json.chatType} conversation. Contacts and groups/channels are now saved in your CRM.`)
      setText(''); setFile(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import WhatsApp Chats, Groups & Channels</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Bring in existing WhatsApp exports (Export chat → Without media) or the JSON produced by the WhatsApp Web bridge.
          Contacts, 1:1 chats, groups and channels are saved into the CRM inbox and pipelines.
        </p>
      </div>
      <form onSubmit={submit} className="space-y-4 rounded-xl border border-border bg-card p-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1 text-sm">
            <span>Chat type</span>
            <select value={chatType} onChange={(e) => setChatType(e.target.value as ChatType)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2">
              <option value="contact">1:1 Contact</option>
              <option value="group">Group</option>
              <option value="channel">Channel</option>
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>Group / Channel / Contact name</span>
            <input value={chatName} onChange={(e) => setChatName(e.target.value)}
              placeholder="e.g. Umrah Group" className="w-full rounded-lg border border-border bg-background px-3 py-2" />
          </label>
          <label className="space-y-1 text-sm">
            <span>Phone (optional, 1:1 only)</span>
            <input value={defaultPhone} onChange={(e) => setDefaultPhone(e.target.value)}
              placeholder="923001112233" className="w-full rounded-lg border border-border bg-background px-3 py-2" />
          </label>
        </div>
        <label className="block space-y-1 text-sm">
          <span>Upload WhatsApp export (.txt / .json)</span>
          <input type="file" accept=".txt,.json,.csv" onChange={(e) => setFile(e.target.files?.[0] || null)}
            className="w-full rounded-lg border border-border bg-background px-3 py-2" />
        </label>
        <label className="block space-y-1 text-sm">
          <span>Or paste chat text / JSON</span>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8}
            placeholder={'12/24/26, 10:15 AM - Awais Zahid: Assalam o alaikum\n12/24/26, 10:16 AM - You: Walaikum assalam'}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs" />
        </label>
        <button type="submit" disabled={busy || (!file && !text.trim())}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
          <Upload className="size-4" /> {busy ? 'Importing…' : 'Import into CRM'}
        </button>
      </form>
      {result && <p className="rounded-lg border border-green-500/40 bg-green-500/10 p-3 text-sm">{result}</p>}
      {error && <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-500">{error}</p>}
    </div>
  )
}
