import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'

const GRAPH_VERSION = 'v21.0'
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`

export class MessengerApiError extends Error {
  readonly status: number
  readonly code?: number
  constructor(message: string, status: number, code?: number) {
    super(message)
    this.name = 'MessengerApiError'
    this.status = status
    this.code = code
  }
}

async function parseGraphJson(res: Response) {
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg = json?.error?.message || `Meta Graph API HTTP ${res.status}`
    throw new MessengerApiError(msg, res.status, json?.error?.code)
  }
  return json
}

export interface MessengerCredentials {
  pageId: string
  pageName: string | null
  pageAccessToken: string
  ownerUserId: string
}

export async function loadAccountMessengerCredentials(
  db: SupabaseClient,
  accountId: string,
): Promise<MessengerCredentials> {
  const { data, error } = await db
    .from('messenger_configs')
    .select('page_id, page_name, page_access_token, user_id, is_active')
    .eq('account_id', accountId)
    .maybeSingle()

  if (error || !data) {
    throw new Error('Messenger is not configured for this account')
  }
  if (!data.is_active) {
    throw new Error('Messenger integration is disabled for this account')
  }

  return {
    pageId: data.page_id as string,
    pageName: (data.page_name as string | null) ?? null,
    pageAccessToken: decrypt(data.page_access_token as string),
    ownerUserId: data.user_id as string,
  }
}

export async function getMessengerPageInfo(args: {
  pageId: string
  pageAccessToken: string
}): Promise<{ id: string; name: string }> {
  // Query `/me` with the Page Access Token instead of `/{pageId}` because
  // `/{pageId}?fields=id,name` requires `pages_read_engagement`, whereas a
  // Messenger-scoped Page Access Token works directly on `/me`.
  const url = new URL(`${GRAPH_BASE}/me`)
  url.searchParams.set('fields', 'id,name')
  url.searchParams.set('access_token', args.pageAccessToken)
  const data = await parseGraphJson(await fetch(url.toString(), { method: 'GET' }))
  const resolvedId = String(data.id ?? '')
  if (resolvedId && resolvedId !== args.pageId) {
    throw new MessengerApiError(
      `This Page Access Token belongs to Page ID ${resolvedId}, not ${args.pageId}.`,
      400,
    )
  }
  return { id: resolvedId || args.pageId, name: String(data.name ?? '') }
}

export async function getMessengerUserProfile(args: {
  pageAccessToken: string
  psid: string
}): Promise<{ name?: string; avatarUrl?: string } | null> {
  try {
    const url = new URL(`${GRAPH_BASE}/${encodeURIComponent(args.psid)}`)
    url.searchParams.set('fields', 'first_name,last_name,profile_pic')
    url.searchParams.set('access_token', args.pageAccessToken)
    const res = await fetch(url.toString(), { method: 'GET' })
    if (!res.ok) return null
    const data = await res.json().catch(() => null)
    if (!data) return null
    const parts = [data.first_name, data.last_name].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0,
    )
    return {
      name: parts.length > 0 ? parts.join(' ').trim() : undefined,
      avatarUrl: typeof data.profile_pic === 'string' ? data.profile_pic : undefined,
    }
  } catch {
    return null
  }
}

export async function sendMessengerText(args: {
  pageAccessToken: string
  recipientPsid: string
  text: string
}): Promise<{ messageId: string | null }> {
  const url = new URL(`${GRAPH_BASE}/me/messages`)
  url.searchParams.set('access_token', args.pageAccessToken)

  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_type: 'RESPONSE',
      recipient: { id: args.recipientPsid },
      message: { text: args.text },
    }),
  })
  const data = await parseGraphJson(res)
  return {
    messageId: typeof data.message_id === 'string' ? data.message_id : null,
  }
}

export async function sendMessengerTypingOn(args: {
  pageAccessToken: string
  recipientPsid: string
}): Promise<void> {
  const url = new URL(`${GRAPH_BASE}/me/messages`)
  url.searchParams.set('access_token', args.pageAccessToken)

  await fetch(url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { id: args.recipientPsid },
      sender_action: 'typing_on',
    }),
  })
}
