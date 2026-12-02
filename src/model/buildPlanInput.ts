// Store snapshot (+ optional What-If scenario) → fully resolved, JSON-serializable PlanInput (PLAN §5.1).
import type { AccountPlan, PlanInput } from '../engine/types';
import type { Account, ISODate, Scenario, StoreSnapshot } from './schema';
import { applyOverrides } from './overrides';

function toPlan(a: Account): AccountPlan {
  const c = JSON.parse(JSON.stringify(a)) as Partial<Account>;
  delete c.archived; delete c.createdAt; delete c.updatedAt; delete c.notes;
  return c as AccountPlan;
}

const todayISO = (): ISODate => new Date().toISOString().slice(0, 10);

/**
 * - drops archived accounts;
 * - plan start = the latest balanceAsOf among accounts with a non-zero balance (else among all accounts,
 *   else `today`). The engine uses its month; balances older than that are used as-is;
 * - applies scenario overrides (src/model/overrides.ts);
 * - resolves the return preset: an unknown preset name falls back to 'moderate'.
 */
export function buildPlanInput(store: StoreSnapshot, scenario?: Scenario, today?: ISODate): PlanInput {
  const accounts = store.accounts.filter((a) => !a.archived).map(toPlan);
  const parts = applyOverrides(
    { household: store.household, accounts, incomeStreams: store.incomeStreams, assumptions: store.assumptions },
    scenario?.overrides,
  );
  if (!(parts.assumptions.preset in parts.assumptions.presets)) parts.assumptions.preset = 'moderate';
  const dated = (xs: AccountPlan[]) => xs.map((a) => a.balanceAsOf).filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d ?? '')).sort();
  const funded = dated(parts.accounts.filter((a) => a.balance > 0));
  const all = dated(parts.accounts);
  const startDate = (funded.length ? funded[funded.length - 1] : all.length ? all[all.length - 1] : (today ?? todayISO())).slice(0, 10);
  return {
    startDate,
    household: parts.household,
    accounts: parts.accounts,
    incomeStreams: parts.incomeStreams,
    healthcare: JSON.parse(JSON.stringify(store.healthcare)),
    assumptions: parts.assumptions,
  };
}
