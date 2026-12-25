'use client'

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Loader2, QrCode, RefreshCw, Smartphone, WifiOff } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

type BridgeStatus = {
  state: 'connected' | 'waiting' | 'offline'
  qrData: string | null
  updatedAt: string | null
  connectedAt: string | null
  inboundCount: number
  deliveredCount: number
  lastError: string | null
}

const POLL_MS = 3000

/**
 * Auto-refreshing WhatsApp Web QR pairing card.
 * The companion bridge publishes a fresh QR (rotates ~20s) to
 * `wa_bridge_pairing`; this card polls the auth-protected status route and
 * renders the current QR so the user can scan it from the CRM portal even
 * while Meta's Cloud API is restricted (5258005).
 */
export function WhatsappQrBridge({ compact = false, large = false }: { compact?: boolean; large?: boolean }) {
  const [status, setStatus] = useState<BridgeStatus | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/whatsapp/bridge-qr', { cache: 'no-store' })
      if (!res.ok) return
      setStatus((await res.json()) as BridgeStatus)
    } catch {
      // Keep the last known state; next poll will retry.
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), POLL_MS)
    return () => clearInterval(timer)
  }, [load])

  const connected = status?.state === 'connected'
  const offline = status?.state === 'offline'

  return (
    <Card
      className={cn(
        compact ? 'w-full' : 'border-primary/40 bg-primary/[0.03]',
        connected && 'border-status-good/40',
      )}
      data-testid="whatsapp-qr-bridge"
    >
      <CardHeader className={compact ? 'pb-3' : undefined}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={cn(
                'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg',
                connected
                  ? 'bg-status-good/15 text-status-good'
                  : offline
                    ? 'bg-status-warning/15 text-status-warning'
                    : 'bg-primary/15 text-primary',
              )}
            >
              {connected ? (
                <CheckCircle2 className="size-5" />
              ) : offline ? (
                <WifiOff className="size-5" />
              ) : (
                <QrCode className="size-5" />
              )}
            </span>
            <div>
              <CardTitle className="text-base">
                {connected ? 'WhatsApp connected' : 'Connect WhatsApp (live QR)'}
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs">
                {connected
                  ? 'Linked device is live — messages sync to the CRM and AI replies are delivered.'
                  : 'Scan the auto-refreshing QR to link your business WhatsApp directly to this CRM.'}
              </CardDescription>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 shrink-0"
            onClick={() => void load()}
            title="Refresh QR now"
            aria-label="Refresh QR now"
          >
            <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
          </Button>
        </div>
      </CardHeader>

      <CardContent className={compact ? 'pt-0' : undefined}>
        {connected ? (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-status-good/30 bg-status-good/5 px-4 py-3 text-sm">
            <span className="inline-flex items-center gap-2 font-medium text-status-good">
              <span className="size-2 rounded-full bg-status-good" />
              Live sync active
            </span>
            <span className="text-muted-foreground">
              {status?.inboundCount ?? 0} messages received · {status?.deliveredCount ?? 0} replies delivered
            </span>
          </div>
        ) : offline ? (
          <div className="flex items-center gap-3 rounded-lg border border-status-warning/30 bg-status-warning/5 px-4 py-3 text-sm text-muted-foreground">
            <Loader2 className="size-4 shrink-0 animate-spin text-status-warning" />
            <span>
              Bridge is restarting and generating a fresh QR. Wait a few seconds — this page refreshes automatically every 3 seconds.
            </span>
          </div>
        ) : (
          <div
            className={cn(
              'grid gap-5 sm:items-center',
              large ? 'sm:grid-cols-[300px_minmax(0,1fr)]' : 'sm:grid-cols-[220px_minmax(0,1fr)]',
            )}
          >
            <div className="flex justify-center sm:justify-start">
              <div className="rounded-xl border border-border bg-white p-2 shadow-sm">
                {status?.qrData ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={status.updatedAt ?? 'qr'}
                    src={status.qrData}
                    alt="WhatsApp linking QR code"
                    className={cn('object-contain', large ? 'size-[280px]' : 'size-[200px]')}
                  />
                ) : (
                  <div
                    className={cn(
                      'flex items-center justify-center text-muted-foreground',
                      large ? 'size-[280px]' : 'size-[200px]',
                    )}
                  >
                    <Loader2 className="size-6 animate-spin" />
                  </div>
                )}
              </div>
            </div>
            <ol className="space-y-2.5 text-sm text-muted-foreground">
              <li className="flex gap-2.5">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">1</span>
                <span>Open <strong className="text-foreground">WhatsApp</strong> on your phone.</span>
              </li>
              <li className="flex gap-2.5">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">2</span>
                <span>Go to <strong className="text-foreground">Linked devices → Link a device</strong>.</span>
              </li>
              <li className="flex gap-2.5">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">3</span>
                <span>Scan this QR. It refreshes automatically, so you never need to wait for an old code.</span>
              </li>
            </ol>
          </div>
        )}

        {!compact && (
          <p className="mt-4 flex items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
            <Smartphone className="size-3.5 shrink-0" />
            Use the phone that holds your business WhatsApp. No Meta Dashboard confirmation required.
          </p>
        )}
      </CardContent>
    </Card>
  )
}
