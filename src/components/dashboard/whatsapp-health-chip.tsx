'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'

import type { PhoneHealth } from '@/lib/whatsapp/phone-health'
import { cn } from '@/lib/utils'

const DOT_CLASS = {
  GREEN: 'bg-status-good',
  YELLOW: 'bg-status-warning',
  RED: 'bg-status-critical',
  UNKNOWN: 'bg-muted-foreground/60',
} as const

export function WhatsAppHealthChip() {
  const t = useTranslations('Dashboard.overview.health')
  const format = useFormatter()
  const [health, setHealth] = useState<PhoneHealth | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = () => {
      fetch('/api/whatsapp/health', { cache: 'no-store' })
        .then((res) => (res.ok ? (res.json() as Promise<PhoneHealth>) : null))
        .then((body) => {
          if (!cancelled && body) setHealth(body)
        })
        .catch(() => {})
    }
    load()
    // Keep retrying automatically so the chip recovers as soon as Meta lifts a restriction.
    const timer = setInterval(load, 60000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  if (!health) return null

  const limit =
    health.limit?.kind === 'unlimited'
      ? t('unlimited')
      : health.limit
        ? t('perDay', { count: format.number(health.limit.perDay, { notation: 'compact' }) })
        : null

  const label =
    health.state === 'disconnected'
      ? t('disconnected')
      : health.state === 'restricted'
        ? t('restricted')
        : health.state === 'unavailable'
          ? t('unavailable')
          : [health.displayPhoneNumber, t(`quality.${health.quality}`), limit].filter(Boolean).join(' · ')

  const dot =
    health.state === 'connected'
      ? DOT_CLASS[health.quality]
      : health.state === 'disconnected'
        ? DOT_CLASS.RED
        : health.state === 'restricted'
          ? DOT_CLASS.YELLOW
          : DOT_CLASS.UNKNOWN

  return (
    <Link
      href="/settings?tab=whatsapp"
      title={t('title')}
      className="inline-flex h-8 max-w-full items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className={cn('size-2 shrink-0 rounded-full', dot)} aria-hidden />
      <span className="truncate">{label}</span>
    </Link>
  )
}
