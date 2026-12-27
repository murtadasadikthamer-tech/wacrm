-- Facebook Messenger integration (Phase 1: unified inbox + AI auto-reply)

CREATE TABLE IF NOT EXISTS public.messenger_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL UNIQUE REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  page_id text NOT NULL UNIQUE,
  page_name text,
  page_access_token text NOT NULL,
  verify_token text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.messenger_configs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS messenger_configs_select ON public.messenger_configs;
CREATE POLICY messenger_configs_select ON public.messenger_configs
  FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS messenger_configs_insert ON public.messenger_configs;
CREATE POLICY messenger_configs_insert ON public.messenger_configs
  FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'::account_role_enum));

DROP POLICY IF EXISTS messenger_configs_update ON public.messenger_configs;
CREATE POLICY messenger_configs_update ON public.messenger_configs
  FOR UPDATE
  USING (is_account_member(account_id, 'admin'::account_role_enum))
  WITH CHECK (is_account_member(account_id, 'admin'::account_role_enum));

DROP POLICY IF EXISTS messenger_configs_delete ON public.messenger_configs;
CREATE POLICY messenger_configs_delete ON public.messenger_configs
  FOR DELETE
  USING (is_account_member(account_id, 'admin'::account_role_enum));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.messenger_configs TO authenticated, service_role;

-- Contact identity for Facebook Messenger (Page-Scoped User ID)
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS messenger_psid text;

CREATE UNIQUE INDEX IF NOT EXISTS contacts_account_messenger_psid_idx
  ON public.contacts (account_id, messenger_psid)
  WHERE messenger_psid IS NOT NULL;

-- Track which channel a conversation belongs to
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'whatsapp';

ALTER TABLE public.conversations
  DROP CONSTRAINT IF EXISTS conversations_channel_check;

ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_channel_check
  CHECK (channel IN ('whatsapp', 'messenger'));

CREATE INDEX IF NOT EXISTS conversations_account_channel_idx
  ON public.conversations (account_id, channel);

NOTIFY pgrst, 'reload schema';
