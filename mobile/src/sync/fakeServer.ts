import { ApiError, type Method } from '../api/http';
import type { BudgetCopy } from '../db/budgets';
import type { NewChange, QueuedChange } from '../db/changeQueue';
import type { ExpenseCopy } from '../db/expenses';
import type { Outcome, PullPage } from './serverChanges';

/** The server rejects a later date. The real one compares with tomorrow in Colombo (ADR-004). */
export const LAST_VALID_DATE = '2026-12-31';

type Result = Pick<Outcome, 'outcome' | 'reason' | 'version'>;
type Stored<T> = T & { seq: number };
export type SeenRequest = { method: Method; path: string; body?: { changes: QueuedChange[] } };

/** One account on the server, in memory, with the rules of SyncPushService and SyncPullService. For tests only. */
export function createFakeServer({ pageSize = 500 } = {}) {
  const expenses = new Map<string, Stored<ExpenseCopy>>();
  const budgets = new Map<string, Stored<BudgetCopy>>();
  const results = new Map<string, { sent: string; result: Result }>();
  let seq = 0;

  const latestBudget = (category: string) =>
    [...budgets.values()]
      .filter(({ categoryCode }) => categoryCode === category)
      .sort((a, b) => b.version - a.version)[0];

  function applyExpense({ op, recordId, baseVersion, payload }: NewChange): Result {
    const current = expenses.get(recordId);
    if (op !== 'create') {
      if (!current) {
        return { outcome: 'rejected', reason: 'NOT_FOUND' };
      }
      if (current.deleted) {
        return op === 'delete'
          ? { outcome: 'applied', version: current.version }
          : { outcome: 'deleted' };
      }
      if (current.version !== baseVersion) {
        return { outcome: 'conflict' };
      }
    }
    if (op !== 'delete' && String(payload?.date) > LAST_VALID_DATE) {
      return { outcome: 'rejected', reason: 'INVALID_DATE' };
    }
    if (op === 'create' && current) {
      return { outcome: 'rejected', reason: 'ID_TAKEN' };
    }
    const version = (current?.version ?? 0) + 1;
    const details = op === 'delete' ? { ...current!, note: '' } : (payload as ExpenseCopy);
    const deleted = op === 'delete';
    expenses.set(recordId, { ...details, id: recordId, version, deleted, seq: ++seq });
    return { outcome: 'applied', version };
  }

  function applyBudget({ op, recordId, baseVersion, payload }: NewChange): Result {
    const latest = latestBudget(recordId);
    const version = latest?.version ?? 0;
    const effectiveMonth = String(payload?.effectiveMonth);
    if (op === 'clear' && latest?.amountMinor === null && effectiveMonth >= latest.effectiveMonth) {
      // Already cleared, so it is done whatever the version (ADR-004).
      return { outcome: 'applied', version };
    }
    if (version !== baseVersion) {
      return { outcome: 'conflict' };
    }
    if (latest && effectiveMonth < latest.effectiveMonth) {
      return { outcome: 'rejected', reason: 'INVALID_MONTH' };
    }
    budgets.set(`${recordId} ${effectiveMonth}`, {
      categoryCode: recordId,
      effectiveMonth,
      amountMinor: (payload?.amountMinor as number | undefined) ?? null,
      currency: (payload?.currency as string | undefined) ?? null,
      version: version + 1,
      seq: ++seq,
    });
    return { outcome: 'applied', version: version + 1 };
  }

  function pushAll(changes: QueuedChange[]): Outcome[] {
    const records = new Set(changes.map((change) => `${change.entityType} ${change.recordId}`));
    if (changes.length > 100 || records.size < changes.length) {
      throw new ApiError(400, undefined, []);
    }
    return changes.map(push);
  }

  function push(change: QueuedChange): Outcome {
    const sent = JSON.stringify(change);
    const stored = results.get(change.changeId);
    let result: Result;
    if (!stored) {
      if (change.op !== 'create' && change.baseVersion === null) {
        result = { outcome: 'rejected', reason: 'INVALID_CHANGE' };
      } else {
        result = change.entityType === 'expense' ? applyExpense(change) : applyBudget(change);
      }
      results.set(change.changeId, { sent, result });
    } else if (stored.sent !== sent) {
      result = { outcome: 'rejected', reason: 'CHANGE_ID_REUSED' };
    } else if (stored.result.outcome === 'applied') {
      result = { ...stored.result, outcome: 'duplicate' };
    } else {
      result = stored.result;
    }
    const done = result.outcome === 'applied' || result.outcome === 'duplicate';
    const copy =
      change.entityType === 'expense'
        ? { expense: expenses.get(change.recordId) }
        : { budget: latestBudget(change.recordId) };
    return { changeId: change.changeId, ...result, ...(done ? {} : copy) };
  }

  function pull(cursor: number): PullPage {
    const changed = [...expenses.values(), ...budgets.values()]
      .filter((row) => row.seq > cursor)
      .sort((a, b) => a.seq - b.seq);
    const page = changed.slice(0, pageSize);
    return {
      expenses: page.filter((row) => 'id' in row),
      budgets: page.filter((row) => !('id' in row)) as Stored<BudgetCopy>[],
      cursor: page.at(-1)?.seq ?? cursor,
      hasMore: changed.length > pageSize,
    };
  }

  const server = {
    requests: [] as SeenRequest[],
    /** Runs before the server handles a request. Throw to fail it. */
    before: (_request: SeenRequest): void => {},
    /** Runs after the server handled a request. Throw to lose the answer, or change it. */
    after: (_request: SeenRequest, _answer: any): void => {},

    /** Stands in for `session.request`. */
    async request<T>(method: Method, path: string, body?: unknown): Promise<T> {
      // Copied as JSON, like a real request and answer.
      const request = JSON.parse(JSON.stringify({ method, path, body })) as SeenRequest;
      server.requests.push(request);
      server.before(request);
      const url = new URL(path, 'http://server');
      const answer = JSON.parse(
        JSON.stringify(
          url.pathname === '/v1/sync/push'
            ? { outcomes: pushAll(request.body!.changes) }
            : pull(Number(url.searchParams.get('cursor') ?? 0)),
        ),
      );
      server.after(request, answer);
      return answer;
    },

    /** The expenses that are not deleted. */
    liveExpenses: () => [...expenses.values()].filter(({ deleted }) => !deleted),
    /** Forgets the idempotency keys, as after 90 days. */
    expireKeys: () => results.clear(),
  };
  return server;
}
