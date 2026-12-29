import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { ConnectPluggyCard } from './ConnectPluggyCard';

const mock = vi.hoisted(() => ({ execute: vi.fn(), fetch: vi.fn() }));
vi.mock('@shared/runtime/runtime-provider', () => ({
  useRuntime: () => ({ services: () => ({ bankSync: { getConnection: () => null } }) }),
}));
vi.mock('@shared/runtime/mutation-router', () => ({ executeSpaceMutation: mock.execute }));
vi.mock('../lib/pluggy', () => ({ fetchPluggyAccounts: mock.fetch }));

beforeEach(() => {
  mock.execute.mockReset().mockResolvedValue({
    Provider: 'pluggy',
    BudgetID: 1,
    AccessURL: 'https://api.pluggy.ai',
    ConfigJSON: JSON.stringify({
      clientId: 'client',
      clientSecret: 'secret',
      itemIds: ['one', 'two'],
    }),
  });
  mock.fetch.mockReset();
});

it('only saves verified connections and keeps the secret out of the query key', async () => {
  const client = new QueryClient();
  const user = userEvent.setup();
  const saved = vi.fn();
  mock.fetch.mockResolvedValueOnce({ errors: ['Access denied'], accounts: [] });
  mock.fetch.mockResolvedValueOnce({ errors: [], accounts: [{ id: 'account' }] });
  render(
    <QueryClientProvider client={client}>
      <ConnectPluggyCard budgetId={1} onSaved={saved} />
    </QueryClientProvider>
  );
  await user.type(screen.getByLabelText('Client ID'), 'client');
  await user.type(screen.getByLabelText('Client Secret'), 'secret');
  await user.type(screen.getByLabelText(/Connection IDs/), 'one, two, one');
  const submit = screen.getByRole('button', { name: 'Verify and save' });
  await user.click(submit);
  await waitFor(() => expect(submit).toBeEnabled());
  expect(mock.execute).not.toHaveBeenCalled();
  await user.click(submit);
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(mock.execute).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      op: 'bankSync.savePluggyConnection',
      payload: {
        budgetId: 1,
        config: { clientId: 'client', clientSecret: 'secret', itemIds: ['one', 'two'] },
      },
    })
  );
  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((query) => query.queryKey)
    )
  ).not.toContain('secret');
});
