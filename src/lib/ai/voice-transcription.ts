import { loadAiConfig } from './config'
import { downloadMedia, getMediaUrl } from '@/lib/whatsapp/meta-api'

const GROQ_TRANSCRIPTION_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'
const GROQ_TRANSCRIPTION_MODEL = 'whisper-large-v3-turbo'

/**
 * Best-effort transcription of an inbound WhatsApp voice note.
 *
 * Downloads the OGG/opus bytes from Meta using the account's permanent
 * token, then sends them to Groq's Whisper endpoint with the account's
 * encrypted Groq key. Never throws — a failed transcription must not
 * block inbound persistence or the webhook's 200 OK to Meta.
 */
export async function transcribeWhatsappVoiceNote(args: {
  accountId: string
  accessToken: string
  mediaId: string
}): Promise<string | null> {
  try {
    const config = await loadAiConfig(args.accountId)
    if (!config || !config.apiKey || !config.baseUrl?.includes('groq.com')) {
      return null
    }

    const info = await getMediaUrl({
      mediaId: args.mediaId,
      accessToken: args.accessToken,
    })
    const { buffer } = await downloadMedia({
      downloadUrl: info.url,
      accessToken: args.accessToken,
    })
    if (!buffer.length) return null

    const form = new FormData()
    const extension = info.mimeType?.includes('mp4') || info.mimeType?.includes('m4a')
      ? 'm4a'
      : 'ogg'
    const mediaType = extension === 'm4a' ? 'audio/mp4' : 'audio/ogg'
    form.append('file', new Blob([new Uint8Array(buffer)], { type: mediaType }), `voice.${extension}`)
    form.append('model', GROQ_TRANSCRIPTION_MODEL)
    form.append('response_format', 'text')
    form.append('language', 'ur')

    const response = await fetch(GROQ_TRANSCRIPTION_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(25_000),
    })
    if (!response.ok) {
      console.warn('[voice] Groq transcription failed:', response.status)
      return null
    }
    const text = (await response.text()).trim()
    return text || null
  } catch (err) {
    console.warn('[voice] transcription skipped (continuing):', err)
    return null
  }
}
