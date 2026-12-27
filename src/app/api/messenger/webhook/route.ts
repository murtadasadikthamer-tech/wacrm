import { NextResponse, after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import {
  verifyMetaWebhookSignature,
  verifyTokenMatches,
} from '@/lib/whatsapp/webhook-signature'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'
import { decrypt } from '@/lib/whatsapp/encryption'
import { getMessengerUserProfile } from '@/lib/messenger/meta-api'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { reopenClosedConversation } from '@/lib/conversations/reopen'

export const maxDuration = 60

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
  }
  return _adminClient
}

interface MessengerEvent {
  sender?: { id?: string }
  recipient?: { id?: string }
  timestamp?: number
  message?: {
    mid?: string
    text?: string
    is_echo?: boolean
    attachments?: Array<{ type?: string; payload?: { url?: string } }>
  }
  postback?: {
    mid?: string
    title?: string
    payload?: string
  }
}

interface MessengerWebhookPayload {
  object?: string
  entry?: Array<{
    id?: string
    messaging?: MessengerEvent[]
  }>
}

/**
 * GET /api/messenger/webhook
 * Meta webhook verification challenge.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const mode = searchParams.get('hub.mode')
  const token = searchParams.get('hub.verify_token')
  const challenge = searchParams.get('hub.challenge')

  if (mode !== 'subscribe' || !token || !challenge) {
    return new NextResponse('Bad Request', { status: 400 })
  }

  const db = supabaseAdmin()
  const { data: configs, error } = await db
    .from('messenger_configs')
    .select('verify_token')
    .eq('is_active', true)

  if (error || !Array.isArray(configs)) {
    return new NextResponse('Forbidden', { status: 403 })
  }

  const matched = configs.some((c: { verify_token: string | null }) => {
    if (typeof c.verify_token !== 'string' || !c.verify_token.length) return false
    try {
      const stored = decrypt(c.verify_token)
      return verifyTokenMatches(stored, token)
    } catch {
      // Fall back in case a token was stored unencrypted
      return verifyTokenMatches(c.verify_token, token)
    }
  })

  if (!matched) {
    return new NextResponse('Forbidden', { status: 403 })
  }

  return new NextResponse(challenge, { status: 200 })
}

/**
 * POST /api/messenger/webhook
 * Receives Facebook Messenger page messaging events.
 */
export async function POST(request: Request) {
  const rawBody = await readCappedBody(request)
  if (rawBody === null) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }

  const sig = request.headers.get('x-hub-signature-256')
  if (!verifyMetaWebhookSignature(rawBody, sig)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let payload: MessengerWebhookPayload
  try {
    payload = JSON.parse(rawBody) as MessengerWebhookPayload
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  if (payload.object !== 'page' || !Array.isArray(payload.entry)) {
    return NextResponse.json({ status: 'ignored' }, { status: 200 })
  }

  after(async () => {
    for (const entry of payload.entry ?? []) {
      const pageId = entry.id
      if (!pageId || !Array.isArray(entry.messaging)) continue
      for (const event of entry.messaging) {
        try {
          await processMessagingEvent(pageId, event)
        } catch (err) {
          console.error('[messenger/webhook] event processing failed:', err)
        }
      }
    }
  })

  return NextResponse.json({ status: 'received' }, { status: 200 })
}

async function processMessagingEvent(pageId: string, event: MessengerEvent) {
  // Skip echoes (messages sent by the page itself)
  if (event.message?.is_echo) return

  const senderPsid = event.sender?.id
  if (!senderPsid || senderPsid === pageId) return

  const mid = event.message?.mid ?? event.postback?.mid ?? null
  const text =
    event.message?.text?.trim() ??
    event.postback?.title?.trim() ??
    event.postback?.payload?.trim() ??
    ''
  const firstAttachment = event.message?.attachments?.[0]
  const attachmentUrl = firstAttachment?.payload?.url ?? null
  const attachmentType = firstAttachment?.type ?? null

  if (!text && !attachmentUrl) return

  const db = supabaseAdmin()
  const { data: config, error: cfgErr } = await db
    .from('messenger_configs')
    .select('account_id, user_id, page_access_token, is_active')
    .eq('page_id', pageId)
    .maybeSingle()

  if (cfgErr || !config || !config.is_active) return

  const accountId = config.account_id as string
  const ownerUserId = config.user_id as string

  // Deduplicate by Meta message id
  if (mid) {
    const { data: existingMsg } = await db
      .from('messages')
      .select('id')
      .eq('message_id', mid)
      .maybeSingle()
    if (existingMsg) return
  }

  // Upsert contact by (account_id, messenger_psid)
  let { data: contact } = await db
    .from('contacts')
    .select('id, name, avatar_url')
    .eq('account_id', accountId)
    .eq('messenger_psid', senderPsid)
    .maybeSingle()

  if (!contact) {
    let profile: { name?: string; avatarUrl?: string } | null = null
    try {
      const token = decrypt(config.page_access_token as string)
      profile = await getMessengerUserProfile({
        pageAccessToken: token,
        psid: senderPsid,
      })
    } catch {
      profile = null
    }

    const { data: created, error: createErr } = await db
      .from('contacts')
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        phone: '',
        messenger_psid: senderPsid,
        name: profile?.name ?? `Messenger User (${senderPsid.slice(-4)})`,
        avatar_url: profile?.avatarUrl ?? null,
      })
      .select('id, name, avatar_url')
      .single()

    if (createErr || !created) {
      // Retry select in case of concurrent insert race
      const { data: retried } = await db
        .from('contacts')
        .select('id, name, avatar_url')
        .eq('account_id', accountId)
        .eq('messenger_psid', senderPsid)
        .maybeSingle()
      contact = retried
    } else {
      contact = created
    }
  }

  if (!contact) return

  // Find or create the Messenger conversation for this contact
  let { data: conversation } = await db
    .from('conversations')
    .select('id, status, unread_count')
    .eq('account_id', accountId)
    .eq('contact_id', contact.id)
    .eq('channel', 'messenger')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const nowIso = event.timestamp
    ? new Date(event.timestamp).toISOString()
    : new Date().toISOString()

  const contentType = attachmentUrl
    ? attachmentType === 'image' || attachmentType === 'video' || attachmentType === 'audio'
      ? attachmentType
      : 'document'
    : 'text'

  const previewText = text || `[${contentType}]`

  if (!conversation) {
    const { data: createdConv, error: convErr } = await db
      .from('conversations')
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        contact_id: contact.id,
        channel: 'messenger',
        status: 'open',
        last_message_text: previewText,
        last_message_at: nowIso,
        first_inbound_at: nowIso,
        last_inbound_at: nowIso,
        unread_count: 1,
      })
      .select('id, status, unread_count')
      .single()

    if (convErr || !createdConv) return
    conversation = createdConv
  } else {
    if (conversation.status === 'closed') {
      await reopenClosedConversation(db, {
        id: conversation.id as string,
        status: conversation.status as string,
      })
    }
    await db
      .from('conversations')
      .update({
        last_message_text: previewText,
        last_message_at: nowIso,
        last_inbound_at: nowIso,
        unread_count: (conversation.unread_count ?? 0) + 1,
      })
      .eq('id', conversation.id)
  }

  await db.from('messages').insert({
    conversation_id: conversation.id,
    sender_type: 'customer',
    content_type: contentType,
    content_text: text || null,
    media_url: attachmentUrl,
    media_type: attachmentType,
    message_id: mid,
    status: 'delivered',
  })

  // Trigger AI auto-reply for plain-text Messenger messages
  if (text) {
    await dispatchInboundToAiReply({
      accountId,
      conversationId: conversation.id as string,
      contactId: contact.id as string,
      configOwnerUserId: ownerUserId,
      inboundMessageId: mid ?? undefined,
      channel: 'messenger',
    })
  }
}
