import { t } from '@lingui/core/macro';
import {
  AccountTypeEnum,
  dateStringInTimeZone,
  fromDecimalString,
  PLUGGY_API_URL,
  subMilli,
  ZERO_MILLI,
  type BankTransaction,
  type PluggyConfig,
} from '@budgero/core/browser';
import { openTunnel, resetTunnel } from './enable-banking/tunnel';
import type { RemoteAccountSet, RemoteBankAccount } from './provider';

interface Account {
  id: string;
  itemId: string;
  type: 'BANK' | 'CREDIT';
  subtype: string;
  name: string;
  number?: string;
  currencyCode: string;
  balance: number | null;
  bankData?: {
    hasReservedBalance?: boolean;
    reservedBalances?: ReservedBalance[] | null;
  };
}

interface ReservedBalance {
  id?: string;
  name: string;
  availableAmounts: { amount: number }[];
}

interface Investment {
  id: string;
  itemId: string;
  name: string;
  currencyCode: string;
  balance: number | null;
  status: 'ACTIVE' | 'PENDING' | 'TOTAL_WITHDRAWAL';
  date?: string;
}

interface Transaction {
  id: string;
  accountId: string;
  date: string;
  description: string;
  amount: number;
  amountInAccountCurrency?: number | null;
  status: 'PENDING' | 'POSTED';
  merchant?: { name?: string } | null;
  paymentData?: { payer?: { name?: string }; receiver?: { name?: string } } | null;
}

class PluggyError extends Error {
  override name = 'PluggyError';
}

function invalidResponse() {
  return new PluggyError(t`Pluggy returned incomplete data. Try again later.`);
}

async function request<T>(path: string, auth: { apiKey: string } | PluggyConfig): Promise<T> {
  const init: RequestInit =
    'apiKey' in auth
      ? { headers: { 'X-API-KEY': auth.apiKey } }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId: auth.clientId, clientSecret: auth.clientSecret }),
        };
  let response: Response;
  try {
    const tunnel = await openTunnel();
    response = await tunnel.fetch(PLUGGY_API_URL + path, { ...init, redirect: 'error' });
  } catch {
    resetTunnel();
    throw new PluggyError(t`Couldn't reach Pluggy through the Budgero relay. Try again.`);
  }
  // Provider error bodies can contain credentials or bank data. Never persist them.
  if (response.status === 401 || response.status === 403) {
    throw new PluggyError(t`Check your API credentials and shared connections in Pluggy Passport.`);
  }
  if (response.status === 429)
    throw new PluggyError(t`Pluggy's request limit was reached. Try again later.`);
  if (!response.ok) throw new PluggyError(t`Pluggy request failed (${response.status}).`);
  try {
    return (await response.json()) as T;
  } catch {
    throw invalidResponse();
  }
}

function toAccount(account: Account): RemoteBankAccount {
  const card = account.type === 'CREDIT';
  const balance = account.balance == null ? null : fromDecimalString(String(account.balance));
  return {
    id: account.id,
    name: account.name,
    orgName: 'Pluggy Passport',
    accountNumber: account.number,
    currency: account.currencyCode,
    accountType: card
      ? AccountTypeEnum.CREDIT
      : account.subtype === 'SAVINGS_ACCOUNT'
        ? AccountTypeEnum.SAVINGS
        : AccountTypeEnum.CHECKING,
    balance: card && balance !== null ? subMilli(ZERO_MILLI, balance) : balance,
    balanceDate: null,
  };
}

// Pluggy reports the spendable amount in account.balance. Each reserve has its
// own amounts and no transaction feed. Scope the identity to the parent account.
function reserves(account: Account): RemoteBankAccount[] {
  const result = new Map<string, RemoteBankAccount>();
  for (const reserve of account.bankData?.reservedBalances ?? []) {
    const name = reserve.name?.trim();
    if (!name || !reserve.availableAmounts?.length) continue;
    const id = `reserve:${JSON.stringify([account.id, reserve.id || name])}`;
    const amount = reserve.availableAmounts.reduce(
      (sum, entry) => sum + fromDecimalString(String(entry.amount)),
      0
    );
    const previous = result.get(id);
    result.set(id, {
      id,
      name,
      orgName: account.name,
      accountNumber: account.number,
      currency: account.currencyCode,
      accountType: AccountTypeEnum.SAVINGS,
      balanceOnly: true,
      balance: (previous?.balance ?? 0) + amount,
      balanceDate: null,
    });
  }
  return [...result.values()];
}

function toTransaction(row: Transaction, card: boolean): BankTransaction {
  if (!row.id || !['POSTED', 'PENDING'].includes(row.status)) throw invalidResponse();
  const amount = fromDecimalString(String(row.amountInAccountCurrency ?? row.amount));
  const signed = card ? subMilli(ZERO_MILLI, amount) : amount;
  const description = row.description.trim();
  const counterparty =
    row.merchant?.name?.trim() ||
    (signed < 0 ? row.paymentData?.receiver?.name : row.paymentData?.payer?.name)?.trim();
  // Date-only values are already calendar days. Timestamps are UTC, even on devices outside Brazil.
  const date =
    row.date.length === 10
      ? row.date
      : dateStringInTimeZone(new Date(row.date), 'America/Sao_Paulo');
  return {
    id: row.id,
    date,
    amount: signed,
    pending: row.status === 'PENDING',
    payee: counterparty || description,
    memo: counterparty && counterparty !== description ? description : '',
    fields: { description, counterparty, bookingDate: date },
  };
}

async function cursorPages<T>(apiKey: string, path: string, parameters: Record<string, string>) {
  const rows: T[] = [];
  const seen = new Set<string>();
  let query = `?${new URLSearchParams(parameters)}`;
  while (true) {
    if (!query.startsWith('?') || seen.has(query)) throw invalidResponse();
    seen.add(query);
    const page = await request<{ results: T[]; next: string | null }>(`${path}${query}`, {
      apiKey,
    });
    if (!Array.isArray(page.results)) throw invalidResponse();
    rows.push(...page.results);
    if (page.next === null) return rows;
    if (typeof page.next !== 'string') throw invalidResponse();
    query = page.next;
  }
}

async function transactions(apiKey: string, account: Account, from: string) {
  const rows = new Map<string, BankTransaction>();
  const entries = await cursorPages<Transaction>(apiKey, '/v2/transactions', {
    accountId: account.id,
    dateFrom: from,
  });
  for (const row of entries) {
    if (row.accountId !== account.id) throw invalidResponse();
    rows.set(row.id, toTransaction(row, account.type === 'CREDIT'));
  }
  return [...rows.values()];
}

const INVESTMENT_PREFIX = 'investment:';

async function investments(apiKey: string, itemId: string, ids?: Set<string>) {
  const assets = await cursorPages<Investment>(apiKey, '/v2/investments', { itemId });
  const positions = new Map<string, RemoteBankAccount>();
  for (const asset of assets) {
    const id = `${INVESTMENT_PREFIX}${asset.id}`;
    if (ids ? !ids.has(id) : asset.status !== 'ACTIVE') continue;
    if (!asset.id || asset.itemId !== itemId || !asset.currencyCode || !asset.name)
      throw invalidResponse();
    if (asset.status === 'PENDING') continue;
    const balance = asset.status === 'TOTAL_WITHDRAWAL' ? 0 : asset.balance;
    if (balance == null) continue;
    positions.set(id, {
      id,
      name: asset.name,
      orgName: 'Pluggy Passport',
      currency: asset.currencyCode,
      accountType: AccountTypeEnum.INVESTMENT,
      balanceOnly: true,
      balance: fromDecimalString(String(balance)),
      balanceDate: asset.date ?? null,
    });
  }
  return [...positions.values()];
}

/** Passport grants access to selected items. A failed page must never advance a link's sync date. */
export async function fetchPluggyAccounts(
  config: PluggyConfig,
  history?: { from: string; ids?: Set<string> }
): Promise<RemoteAccountSet> {
  const { apiKey } = await request<{ apiKey: string }>('/auth', config);
  if (!apiKey) throw invalidResponse();
  const result: RemoteAccountSet = { accounts: [], errors: [] };
  const ids = history?.ids;
  const loadInvestments = !ids || [...ids].some((id) => id.startsWith(INVESTMENT_PREFIX));
  const loadAccounts = !ids || [...ids].some((id) => !id.startsWith(INVESTMENT_PREFIX));
  const loadReserves = !ids || [...ids].some((id) => id.startsWith('reserve:'));
  for (const itemId of config.itemIds) {
    if (loadAccounts) {
      try {
        const accounts: Account[] = [];
        let page = 1;
        while (true) {
          const data = await request<{ results: Account[]; totalPages: number }>(
            `/accounts?${new URLSearchParams({ itemId, page: String(page) })}`,
            { apiKey }
          );
          if (!Array.isArray(data.results) || !Number.isSafeInteger(data.totalPages))
            throw invalidResponse();
          accounts.push(...data.results);
          if (page >= data.totalPages) break;
          page++;
        }
        for (const account of accounts) {
          const wanted = !ids || ids.has(account.id);
          if (!wanted && !loadReserves) continue;
          if (
            account.type !== 'BANK' &&
            !(account.type === 'CREDIT' && account.subtype === 'CREDIT_CARD')
          )
            continue;
          try {
            if (!account.id || account.itemId !== itemId || !account.currencyCode)
              throw invalidResponse();
            let details = account;
            if (
              loadReserves &&
              account.bankData?.hasReservedBalance &&
              !account.bankData.reservedBalances
            ) {
              try {
                const detail = await request<Account>(
                  `/accounts/${encodeURIComponent(account.id)}`,
                  { apiKey }
                );
                if (detail.id !== account.id) throw invalidResponse();
                details = { ...account, bankData: detail.bankData };
              } catch {
                const messages = history ? result.errors : (result.warnings ??= []);
                messages.push(t`Couldn't load reserved balances for ${account.name}.`);
              }
            }
            if (loadReserves) {
              result.accounts.push(
                ...reserves(details).filter((reserve) => !ids || ids.has(reserve.id))
              );
            }
            if (wanted) {
              const remote = toAccount(account);
              if (history) remote.transactions = await transactions(apiKey, account, history.from);
              result.accounts.push(remote);
            }
          } catch (error) {
            result.errors.push(
              error instanceof PluggyError ? error.message : invalidResponse().message
            );
          }
        }
      } catch (error) {
        result.errors.push(
          error instanceof PluggyError ? error.message : invalidResponse().message
        );
      }
    }
    if (loadInvestments) {
      try {
        result.accounts.push(...(await investments(apiKey, itemId, ids)));
      } catch {
        // Some institutions don't share investments. Keep their bank feeds usable.
        const messages = history ? result.errors : (result.warnings ??= []);
        messages.push(t`Couldn't load investments from one of your Pluggy connections.`);
      }
    }
  }
  return result;
}
