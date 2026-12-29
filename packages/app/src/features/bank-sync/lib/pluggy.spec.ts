import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchPluggyAccounts } from './pluggy';

const request = vi.hoisted(() => vi.fn());
vi.mock('./enable-banking/tunnel', () => ({
  openTunnel: async () => ({ fetch: request }),
  resetTunnel: vi.fn(),
}));

const config = { clientId: 'client', clientSecret: 'secret', itemIds: ['item'] };
const card = {
  id: 'card',
  itemId: 'item',
  name: 'Cartão',
  type: 'CREDIT',
  subtype: 'CREDIT_CARD',
  currencyCode: 'BRL',
  balance: 50.15,
};
const bank = { ...card, id: 'bank', name: 'Conta', type: 'BANK', subtype: 'CHECKING_ACCOUNT' };
const row = {
  id: 'purchase',
  accountId: 'card',
  date: '2026-12-01T01:30:00Z',
  amount: 15.23,
  description: 'Compra',
  status: 'POSTED',
};

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValueOnce(Response.json({ apiKey: 'key' }));
  request.mockResolvedValueOnce(Response.json({ results: [card, bank], totalPages: 1 }));
});

describe('Pluggy Passport', () => {
  it('lists each reserve as a separate savings account and keeps the spendable balance intact', async () => {
    request.mockReset();
    request.mockResolvedValueOnce(Response.json({ apiKey: 'key' }));
    request.mockResolvedValueOnce(
      Response.json({
        results: [{ ...bank, bankData: { hasReservedBalance: true } }],
        totalPages: 1,
      })
    );
    request.mockResolvedValueOnce(
      Response.json({
        ...bank,
        bankData: {
          reservedBalances: [
            { name: 'Cofrinho', availableAmounts: [{ amount: 20.18 }, { amount: 5 }] },
            { name: 'Reserva', availableAmounts: [{ amount: 0 }] },
          ],
        },
      })
    );
    request.mockResolvedValueOnce(Response.json({ results: [], next: null }));
    const result = await fetchPluggyAccounts(config);
    expect(result.errors).toEqual([]);
    expect(result.accounts).toMatchObject([
      { name: 'Cofrinho', accountType: 'Savings', balanceOnly: true, balance: 25180 },
      { name: 'Reserva', accountType: 'Savings', balanceOnly: true, balance: 0 },
      { id: 'bank', balance: 50150 },
    ]);
    expect(new Set(result.accounts.map((account) => account.id)).size).toBe(3);
  });

  it('discovers active investments across pages and keeps withdrawn positions out of setup', async () => {
    const asset = {
      id: 'fund',
      itemId: 'item',
      name: 'CDB',
      currencyCode: 'BRL',
      balance: 110.45,
      status: 'ACTIVE',
    };
    request.mockResolvedValueOnce(
      Response.json({ results: [asset], next: '?itemId=item&after=abc' })
    );
    request.mockResolvedValueOnce(
      Response.json({ results: [{ ...asset, id: 'old', status: 'TOTAL_WITHDRAWAL' }], next: null })
    );
    const result = await fetchPluggyAccounts(config);
    expect(result.accounts).toHaveLength(3);
    expect(result.accounts[2]).toMatchObject({
      id: 'investment:fund',
      accountType: 'Investment',
      balance: 110450,
    });
    expect(request.mock.calls[2][0]).toBe('https://api.pluggy.ai/v2/investments?itemId=item');
  });

  it('keeps ordinary accounts available when the connection has no investment access', async () => {
    request.mockResolvedValueOnce(new Response(null, { status: 403 }));
    const result = await fetchPluggyAccounts(config);
    expect(result.accounts).toHaveLength(2);
    expect(result.errors).toEqual([]);
  });

  it('uses one API key, follows cursors and only fetches linked accounts', async () => {
    request.mockResolvedValueOnce(
      Response.json({ results: [row], next: '?accountId=card&after=abc' })
    );
    request.mockResolvedValueOnce(
      Response.json({
        results: [{ ...row, id: 'payment', amount: -7, status: 'PENDING' }],
        next: null,
      })
    );
    const result = await fetchPluggyAccounts(config, {
      from: '2026-11-01',
      ids: new Set(['card']),
    });
    expect(result.errors).toEqual([]);
    expect(result.accounts).toMatchObject([
      {
        id: 'card',
        balance: -50150,
        currency: 'BRL',
        transactions: [
          { id: 'purchase', amount: -15230, date: '2026-11-30', pending: false },
          { id: 'payment', amount: 7000, pending: true },
        ],
      },
    ]);
    expect(request).toHaveBeenCalledTimes(4);
    expect(request.mock.calls[0][0]).toBe('https://api.pluggy.ai/auth');
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
      clientId: 'client',
      clientSecret: 'secret',
    });
    expect(request.mock.calls[1][1].headers['X-API-KEY']).toBe('key');
    expect(request.mock.calls[2][0]).toContain(
      '/v2/transactions?accountId=card&dateFrom=2026-11-01'
    );
    expect(request.mock.calls[3][0]).toBe(
      'https://api.pluggy.ai/v2/transactions?accountId=card&after=abc'
    );
  });

  it('keeps bank signs, uses account currency and preserves date-only values', async () => {
    request.mockResolvedValueOnce(
      Response.json({
        results: [{ ...row, accountId: 'bank', amountInAccountCurrency: -12, date: '2026-12-01' }],
        next: null,
      })
    );
    const result = await fetchPluggyAccounts(config, {
      from: '2026-11-01',
      ids: new Set(['bank']),
    });
    expect(result.accounts).toMatchObject([
      {
        balance: 50150,
        transactions: [{ date: '2026-12-01', amount: -12000 }],
      },
    ]);
  });

  it('discards incomplete account history and never follows a foreign cursor', async () => {
    request.mockResolvedValueOnce(Response.json({ results: [row], next: 'https://example.org' }));
    const result = await fetchPluggyAccounts(config, {
      from: '2026-11-01',
      ids: new Set(['card']),
    });
    expect(result.accounts).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(request).toHaveBeenCalledTimes(3);
  });
});
