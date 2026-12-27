import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { engineSendMessengerText } from '@/lib/messenger/send'
import { MessengerApiError } from '@/lib/messenger/meta-api'

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent')
    const body = await request.json().catch(() => null)
    const conversationId =
      typeof body?.conversation_id === 'string' ? body.conversation_id : ''
    const contentText =
      typeof body?.content_text === 'string' ? body.content_text.trim() : ''
    const replyToMessageId =
      typeof body?.reply_to_message_id === 'string'
        ? body.reply_to_message_id
        : undefined

    if (!conversationId || !contentText) {
      return NextResponse.json(
        { error: 'conversation_id and content_text are required' },
        { status: 400 },
      )
    }

    const { data: conversation, error: convErr } = await ctx.supabase
      .from('conversations')
      .select('id, contact_id, channel')
      .eq('id', conversationId)
      .eq('account_id', ctx.accountId)
      .maybeSingle()

    if (convErr || !conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }

    if (conversation.channel !== 'messenger') {
      return NextResponse.json(
        { error: 'Conversation is not a Messenger thread' },
        { status: 400 },
      )
    }

    const db = supabaseAdmin()
    const result = await engineSendMessengerText(db, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      conversationId: conversation.id as string,
      contactId: conversation.contact_id as string,
      text: contentText,
      aiGenerated: false,
      senderType: 'agent',
      replyToMessageId,
    })

    return NextResponse.json({
      success: true,
      message_id: result.messageId,
      message: result.row,
    })
  } catch (err) {
    if (err instanceof MessengerApiError) {
      return NextResponse.json({ error: err.message }, { status: 502 })
    }
    return toErrorResponse(err)
  }
}
