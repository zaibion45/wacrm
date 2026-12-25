import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'

export const dynamic = 'force-dynamic'

// Baileys rotates QR codes roughly every 20s, but a brief sandbox/WhatsApp
// WebSocket reconnect can pause publishes for a few seconds. Keep showing the
// last published QR through short hiccups instead of flipping the portal to
// "offline" while the bridge is actively retrying.
const FRESH_MS = 180_000

export async function GET() {
  try {
    await getCurrentAccount()

    const { data, error } = await supabaseAdmin()
      .from('wa_bridge_pairing')
      .select('state, qr_data, connected_at, updated_at, inbound_count, delivered_count, last_error')
      .eq('id', 1)
      .maybeSingle()
    if (error) throw error

    const updatedAt = data?.updated_at ?? null
    const fresh = updatedAt ? Date.now() - new Date(updatedAt).getTime() < FRESH_MS : false
    const state = !fresh ? 'offline' : data?.state === 'connected' ? 'connected' : 'waiting'

    return NextResponse.json(
      {
        state,
        qrData: state === 'waiting' ? data?.qr_data ?? null : null,
        updatedAt,
        connectedAt: data?.connected_at ?? null,
        inboundCount: data?.inbound_count ?? 0,
        deliveredCount: data?.delivered_count ?? 0,
        lastError: data?.last_error ?? null,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}
