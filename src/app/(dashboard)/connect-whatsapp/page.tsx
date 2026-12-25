'use client'

import { WhatsappQrBridge } from '@/components/settings/whatsapp-qr-bridge'

export default function ConnectWhatsappPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Connect Live WhatsApp
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Scan the auto-refreshing QR with your business WhatsApp to sync real messages into this CRM
          and deliver bilingual replies — no Meta Dashboard confirmation needed.
        </p>
      </div>

      <div className="max-w-3xl">
        <WhatsappQrBridge large />
      </div>

      <div className="max-w-3xl rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">How this works</p>
        <p className="mt-1">
          Your WhatsApp Cloud API is currently blocked by Meta at the app level (error 5258005).
          This linked-device connection reads and replies through your WhatsApp app directly, so
          real customer messages appear in the CRM inbox right away. The QR rotates every ~20
          seconds and this page refreshes automatically — just scan the code you see now.
        </p>
      </div>
    </div>
  )
}
