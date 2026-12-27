import type { SupabaseClient } from '@supabase/supabase-js'
import {
  loadAccountMessengerCredentials,
  sendMessengerText,
} from './meta-api'

export interface EngineSendMessengerTextArgs {
  accountId: string
  userId: string
  conversationId: string
  contactId: string
  text: string
  aiGenerated?: boolean
  senderType?: 'agent' | 'bot'
  replyToMessageId?: string
}

export interface EngineSendMessengerTextResult {
  messageId: string | null
  row: Record<string, unknown> | null
}

/**
 * Send a text reply over Facebook Messenger and persist it into `messages`
 * + update the conversation preview. Mirrors `engineSendText` for WhatsApp.
 */
export async function engineSendMessengerText(
  db: SupabaseClient,
  args: EngineSendMessengerTextArgs,
): Promise<EngineSendMessengerTextResult> {
  const {
    accountId,
    userId,
    conversationId,
    contactId,
    text,
    aiGenerated = false,
    senderType = aiGenerated ? 'bot' : 'agent',
    replyToMessageId,
  } = args

  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select('messenger_psid')
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle()

  if (contactErr || !contact?.messenger_psid) {
    throw new Error('Contact is missing a Messenger PSID')
  }

  const creds = await loadAccountMessengerCredentials(db, accountId)
  const sent = await sendMessengerText({
    pageAccessToken: creds.pageAccessToken,
    recipientPsid: contact.messenger_psid as string,
    text,
  })

  const nowIso = new Date().toISOString()

  const { data: inserted, error: insertErr } = await db
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_type: senderType,
      sender_id: userId,
      content_type: 'text',
      content_text: text,
      message_id: sent.messageId,
      status: 'sent',
      ai_generated: aiGenerated,
      reply_to_message_id: replyToMessageId ?? null,
    })
    .select('*')
    .single()

  if (insertErr) {
    console.error('[messenger/send] message insert failed:', insertErr)
  }

  await db
    .from('conversations')
    .update({
      last_message_text: text,
      last_message_at: nowIso,
      last_reply_at: nowIso,
    })
    .eq('id', conversationId)
    .eq('account_id', accountId)

  return {
    messageId: sent.messageId,
    row: (inserted as Record<string, unknown> | null) ?? null,
  }
}
