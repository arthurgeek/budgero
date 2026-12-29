import { Trans, useLingui } from '@lingui/react/macro';
import { useState } from 'react';
import { ExternalLink, Loader2, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import type { PluggyConfig } from '@budgero/core/browser';
import { track } from '@shared/lib/analytics/track';
import { toErrorCode } from '@shared/lib/analytics/error-codes';
import { getErrorMessage } from '@shared/lib/errors';
import { Button } from '@shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@shared/ui/card';
import { Input } from '@shared/ui/input';
import { Label } from '@shared/ui/label';
import { useConnectPluggy } from '../api/useBankSync';

export function ConnectPluggyCard({
  budgetId,
  existing,
  onSaved,
}: {
  budgetId: number;
  existing?: PluggyConfig;
  onSaved?: () => void;
}) {
  const { t } = useLingui();
  const connect = useConnectPluggy();
  const [name, setName] = useState(existing?.name ?? '');
  const [clientId, setClientId] = useState(existing?.clientId ?? '');
  const [clientSecret, setClientSecret] = useState('');
  const [items, setItems] = useState(existing?.itemIds.join(', ') ?? '');
  const itemIds = [...new Set(items.split(/[\s,]+/).filter(Boolean))];
  const savedSecret = clientId.trim() === existing?.clientId ? existing?.clientSecret : undefined;
  const secret = clientSecret.trim() || savedSecret;

  const submit = async () => {
    if (!secret || !itemIds.length || !clientId.trim() || connect.isPending) return;
    track('bank_connect_started', { provider: 'pluggy' });
    try {
      await connect.mutateAsync({
        budgetId,
        previousClientId: existing?.clientId,
        config: {
          clientId: clientId.trim(),
          clientSecret: secret,
          itemIds,
          ...(name.trim() ? { name: name.trim() } : {}),
        },
      });
      track('bank_connect_finished', { provider: 'pluggy', outcome: 'ok', error_code: 'none' });
      toast.success(t`Connected to Pluggy Passport`);
      onSaved?.();
    } catch (error) {
      track('bank_connect_finished', {
        provider: 'pluggy',
        outcome: 'error',
        error_code: toErrorCode(error, 'bank'),
      });
      toast.error(getErrorMessage(error, t`Couldn't connect to Pluggy Passport`));
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">
          <Trans>Connect Brazilian banks with Pluggy Passport</Trans>
        </CardTitle>
        <CardDescription>
          <Trans>
            Pluggy Passport is free for personal use with your own accounts. Budgero uses read-only
            access through Open Finance to import balances and transactions.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!existing && (
          <ol className="list-decimal pl-5 text-sm space-y-2 text-muted-foreground">
            <li>
              <Trans>
                Create a free account in{' '}
                <a
                  href="https://passport.pluggy.ai/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary hover:underline inline-flex items-center gap-0.5"
                >
                  Pluggy Passport <ExternalLink className="h-3 w-3" />
                </a>
                . Verify your CPF by connecting a bank account in your name.
              </Trans>
            </li>
            <li>
              <Trans>
                In Carteira, select “Conectar minha conta” to add each bank you want to sync.
                Approve access in your bank’s app or website and wait until you return to Passport.
              </Trans>
            </li>
            <li>
              <Trans>
                In Acesso via API, select the connections to share and choose “Criar acesso”. Save
                your Client ID and Client Secret. Passport shows the secret only once.
              </Trans>
            </li>
            <li>
              <Trans>
                In Conexões na API, wait for “Disponível na API” and copy each bank’s itemId. Enter
                the IDs and your credentials below, then select “Verify and save”.
              </Trans>
            </li>
          </ol>
        )}
        <form
          className="space-y-3"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="pluggy-name">
              <Trans>Passport name (optional)</Trans>
            </Label>
            <Input
              id="pluggy-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={connect.isPending}
              maxLength={60}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pluggy-client-id">
              <Trans>Client ID</Trans>
            </Label>
            <Input
              id="pluggy-client-id"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              spellCheck={false}
              required
              disabled={connect.isPending}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pluggy-client-secret">
              <Trans>Client Secret</Trans>
            </Label>
            <Input
              id="pluggy-client-secret"
              type="password"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              autoComplete="new-password"
              placeholder={savedSecret ? t`Leave blank to keep the saved secret` : undefined}
              required={!savedSecret}
              disabled={connect.isPending}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pluggy-items">
              <Trans>Connection IDs (itemId)</Trans>
            </Label>
            <Input
              id="pluggy-items"
              value={items}
              onChange={(e) => setItems(e.target.value)}
              placeholder={t`Separate multiple IDs with commas`}
              spellCheck={false}
              required
              disabled={connect.isPending}
            />
          </div>
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 mt-px" />
            <Trans>
              Your Client ID and Client Secret are stored encrypted inside this budget. Requests are
              encrypted from this browser all the way to Pluggy. Budgero's relay only forwards
              traffic it can't read. Anyone you share this budget with can sync it too.
            </Trans>
          </p>
          <Button
            type="submit"
            disabled={!clientId.trim() || !secret || !itemIds.length || connect.isPending}
          >
            {connect.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            <Trans>Verify and save</Trans>
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
