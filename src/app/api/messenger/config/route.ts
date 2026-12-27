import crypto from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { encrypt } from '@/lib/whatsapp/encryption'
import { getMessengerPageInfo } from '@/lib/messenger/meta-api'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _admin: any = null
function supabaseAdmin() {
  if (!_admin) {
    _admin = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
  }
  return _admin
}

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    const { data, error } = await ctx.supabase
      .from('messenger_configs')
      .select('page_id, page_name, is_active, updated_at, verify_token')
      .eq('account_id', ctx.accountId)
      .maybeSingle()

    if (error) {
      console.error('[messenger/config] GET error:', error)
      return NextResponse.json({ error: 'Failed to load Messenger configuration' }, { status: 500 })
    }

    if (!data) {
      return NextResponse.json({ connected: false })
    }

    return NextResponse.json({
      connected: true,
      page_id: data.page_id,
      page_name: data.page_name,
      is_active: data.is_active,
      updated_at: data.updated_at,
      has_verify_token: Boolean(data.verify_token),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const body = await request.json().catch(() => null)
    const pageId = typeof body?.page_id === 'string' ? body.page_id.trim() : ''
    const rawToken =
      typeof body?.page_access_token === 'string' ? body.page_access_token.trim() : ''
    const rawVerifyToken =
      typeof body?.verify_token === 'string' ? body.verify_token.trim() : ''
    const isActive = typeof body?.is_active === 'boolean' ? body.is_active : true

    if (!pageId || !/^\d+$/.test(pageId)) {
      return NextResponse.json(
        { error: 'Please enter a valid numeric Facebook Page ID.' },
        { status: 400 },
      )
    }

    // Check if another account already claimed this page_id
    const admin = supabaseAdmin()
    const { data: conflict } = await admin
      .from('messenger_configs')
      .select('account_id')
      .eq('page_id', pageId)
      .neq('account_id', ctx.accountId)
      .maybeSingle()

    if (conflict) {
      return NextResponse.json(
        { error: 'This Facebook Page ID is already connected to another account.' },
        { status: 409 },
      )
    }

    const { data: existing } = await ctx.supabase
      .from('messenger_configs')
      .select('page_access_token, verify_token, page_name')
      .eq('account_id', ctx.accountId)
      .maybeSingle()

    if (!rawToken && !existing?.page_access_token) {
      return NextResponse.json(
        { error: 'Page Access Token is required.' },
        { status: 400 },
      )
    }

    let pageName: string | null = existing?.page_name ?? null
    let encryptedToken: string = existing?.page_access_token ?? ''

    if (rawToken) {
      try {
        const info = await getMessengerPageInfo({
          pageId,
          pageAccessToken: rawToken,
        })
        pageName = info.name || pageName
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Meta Graph API rejected the credentials'
        return NextResponse.json(
          { error: `Could not verify Page ID & token with Meta: ${message}` },
          { status: 400 },
        )
      }
      encryptedToken = encrypt(rawToken)
    }

    let plaintextVerifyToken: string | undefined
    let encryptedVerifyToken: string
    if (rawVerifyToken) {
      plaintextVerifyToken = rawVerifyToken
      encryptedVerifyToken = encrypt(rawVerifyToken)
    } else if (existing?.verify_token) {
      encryptedVerifyToken = existing.verify_token as string
    } else {
      plaintextVerifyToken = crypto.randomBytes(24).toString('hex')
      encryptedVerifyToken = encrypt(plaintextVerifyToken)
    }

    const nowIso = new Date().toISOString()
    const { error: upsertErr } = await admin
      .from('messenger_configs')
      .upsert(
        {
          account_id: ctx.accountId,
          user_id: ctx.userId,
          page_id: pageId,
          page_name: pageName,
          page_access_token: encryptedToken,
          verify_token: encryptedVerifyToken,
          is_active: isActive,
          updated_at: nowIso,
        },
        { onConflict: 'account_id' },
      )

    if (upsertErr) {
      console.error('[messenger/config] upsert error:', upsertErr)
      return NextResponse.json(
        { error: 'Failed to save Messenger configuration.' },
        { status: 500 },
      )
    }

    return NextResponse.json({
      connected: true,
      page_id: pageId,
      page_name: pageName,
      is_active: isActive,
      has_verify_token: true,
      ...(plaintextVerifyToken ? { verify_token: plaintextVerifyToken } : {}),
      updated_at: nowIso,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const ctx = await requireRole('admin')
    const { error } = await ctx.supabase
      .from('messenger_configs')
      .delete()
      .eq('account_id', ctx.accountId)

    if (error) {
      console.error('[messenger/config] DELETE error:', error)
      return NextResponse.json(
        { error: 'Failed to disconnect Messenger.' },
        { status: 500 },
      )
    }

    return NextResponse.json({ connected: false })
  } catch (err) {
    return toErrorResponse(err)
  }
}
