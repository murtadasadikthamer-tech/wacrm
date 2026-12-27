'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, MessageCircle, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

interface MessengerStatus {
  connected: boolean;
  page_id?: string;
  page_name?: string | null;
  is_active?: boolean;
  has_verify_token?: boolean;
  verify_token?: string;
  updated_at?: string;
}

export function MessengerConfig() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);

  const [status, setStatus] = useState<MessengerStatus>({ connected: false });
  const [pageId, setPageId] = useState('');
  const [pageAccessToken, setPageAccessToken] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [savedVerifyToken, setSavedVerifyToken] = useState<string | null>(null);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/messenger/webhook`
      : 'https://crm.gamaclinics.com/api/messenger/webhook';

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/messenger/config');
        const data = (await res.json()) as MessengerStatus;
        if (!active) return;
        setStatus(data);
        if (data.page_id) setPageId(data.page_id);
      } catch {
        // Leave default disconnected state
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const copyText = async (value: string, kind: 'url' | 'token') => {
    try {
      await navigator.clipboard.writeText(value);
      if (kind === 'url') {
        setCopiedUrl(true);
        window.setTimeout(() => setCopiedUrl(false), 1800);
      } else {
        setCopiedToken(true);
        window.setTimeout(() => setCopiedToken(false), 1800);
      }
      toast.success('Copied to clipboard');
    } catch {
      toast.error('Could not copy to clipboard');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/messenger/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          page_id: pageId.trim(),
          page_access_token: pageAccessToken.trim() || undefined,
          verify_token: verifyToken.trim() || undefined,
          is_active: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Failed to save Messenger configuration');
        return;
      }
      setStatus(data);
      setPageAccessToken('');
      if (typeof data.verify_token === 'string') {
        setSavedVerifyToken(data.verify_token);
        setVerifyToken('');
      }
      toast.success('Facebook Messenger connected');
    } catch {
      toast.error('Network error while saving Messenger configuration');
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      const res = await fetch('/api/messenger/config', { method: 'DELETE' });
      if (!res.ok) {
        toast.error('Failed to disconnect Messenger');
        return;
      }
      setStatus({ connected: false });
      setPageId('');
      setPageAccessToken('');
      setVerifyToken('');
      setSavedVerifyToken(null);
      toast.success('Facebook Messenger disconnected');
    } catch {
      toast.error('Network error while disconnecting Messenger');
    } finally {
      setDisconnecting(false);
    }
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading Messenger settings…
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-500/10 text-blue-500">
                <MessageCircle className="h-5 w-5" />
              </div>
              <div>
                <CardTitle>Facebook Messenger</CardTitle>
                <CardDescription>
                  Connect a Facebook Page to receive Messenger chats in your unified inbox and auto-reply with AI.
                </CardDescription>
              </div>
            </div>
            <Badge variant={status.connected ? 'default' : 'secondary'}>
              {status.connected ? 'Connected' : 'Not connected'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {status.connected && status.page_name && (
            <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm">
              Connected Page:{' '}
              <span className="font-medium text-foreground">{status.page_name}</span>{' '}
              <span className="text-muted-foreground">({status.page_id})</span>
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-4">
            <Label>Webhook Callback URL</Label>
            <div className="flex gap-2">
              <Input readOnly value={webhookUrl} className="font-mono text-xs" />
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => copyText(webhookUrl, 'url')}
                aria-label="Copy webhook URL"
              >
                {copiedUrl ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              In Meta for Developers → Messenger → Webhooks, set this Callback URL and subscribe to{' '}
              <code className="rounded bg-muted px-1">messages</code> and{' '}
              <code className="rounded bg-muted px-1">messaging_postbacks</code>.
            </p>
          </div>

          {savedVerifyToken && (
            <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4">
              <Label>Verify Token (copy now)</Label>
              <div className="flex gap-2">
                <Input readOnly value={savedVerifyToken} className="font-mono text-xs" />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => copyText(savedVerifyToken, 'token')}
                  aria-label="Copy verify token"
                >
                  {copiedToken ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Paste this exact Verify Token in Meta → Messenger → Webhooks.
              </p>
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="messenger-page-id">Facebook Page ID</Label>
              <Input
                id="messenger-page-id"
                placeholder="e.g. 123456789012345"
                value={pageId}
                onChange={(e) => setPageId(e.target.value)}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="messenger-page-token">Page Access Token</Label>
              <Input
                id="messenger-page-token"
                type="password"
                placeholder={
                  status.connected
                    ? 'Leave blank to keep the saved token'
                    : 'Paste your Meta Page Access Token'
                }
                value={pageAccessToken}
                onChange={(e) => setPageAccessToken(e.target.value)}
                required={!status.connected}
              />
              <p className="text-xs text-muted-foreground">
                Stored encrypted with AES-256-GCM. Requires the{' '}
                <code className="rounded bg-muted px-1">pages_messaging</code> permission.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="messenger-verify-token">Webhook Verify Token</Label>
              <Input
                id="messenger-verify-token"
                placeholder={
                  status.has_verify_token
                    ? 'Leave blank to keep the current verify token'
                    : 'Leave blank to auto-generate a secure token'
                }
                value={verifyToken}
                onChange={(e) => setVerifyToken(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {status.connected ? 'Update configuration' : 'Save & connect'}
              </Button>
              {status.connected && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleDisconnect}
                  disabled={disconnecting}
                  className="text-red-500 hover:text-red-600"
                >
                  {disconnecting ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="mr-2 h-4 w-4" />
                  )}
                  Disconnect
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
