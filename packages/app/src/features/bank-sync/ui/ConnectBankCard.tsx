import { Trans } from '@lingui/react/macro';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { BankProvider } from '@budgero/core/browser';
import { Button } from '@shared/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@shared/ui/tabs';
import { ConnectPluggyCard } from './ConnectPluggyCard';
import { ConnectSimpleFINCard } from './ConnectSimpleFINCard';
import { EnableBankingSetupCard } from './EnableBankingSetupCard';

function defaultProvider(): BankProvider {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  if (zone.startsWith('Europe/') || zone.startsWith('Atlantic/')) return 'enablebanking';
  if (navigator.language.toLowerCase() === 'pt-br' || zone === 'America/Sao_Paulo') return 'pluggy';
  return 'simplefin';
}

const providers = [
  { id: 'simplefin', label: <Trans>US & Canada</Trans>, Card: ConnectSimpleFINCard },
  { id: 'enablebanking', label: <Trans>Europe</Trans>, Card: EnableBankingSetupCard },
  { id: 'pluggy', label: <Trans>Brazil</Trans>, Card: ConnectPluggyCard },
] as const;

export function ConnectBankCard({
  budgetId,
  connected = [],
}: {
  budgetId: number;
  connected?: BankProvider[];
}) {
  const [open, setOpen] = useState(false);
  const available = providers.filter(({ id }) => !connected.includes(id));
  if (!available.length) return null;

  if (connected.length && !open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Plus className="h-3.5 w-3.5 mr-1.5" />
        <Trans>Connect another provider</Trans>
      </Button>
    );
  }
  if (available.length === 1) {
    const { Card } = available[0];
    return <Card budgetId={budgetId} />;
  }

  const preferred = defaultProvider();
  return (
    <Tabs
      defaultValue={available.find(({ id }) => id === preferred)?.id ?? available[0].id}
      className="space-y-3"
    >
      <TabsList className="flex w-full">
        {available.map(({ id, label }) => (
          <TabsTrigger key={id} value={id} className="flex-1">
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {available.map(({ id, Card }) => (
        <TabsContent key={id} value={id}>
          <Card budgetId={budgetId} />
        </TabsContent>
      ))}
    </Tabs>
  );
}
