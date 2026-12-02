# QA Report — Phase 1 (engine, data, storage, privacy)

Independent black-box QA (agent E). The engine implementation (`src/engine/*.ts` other than `types.ts`,
`index.ts` and the header comment of `simulate.ts`) and `tests/engine/**` were **not** read. All expected
values are computed independently inside the tests (spreadsheet-style reference loops).

QA tests: `tests/qa/` — `engineMath.test.ts`, `edgeCases.test.ts`, `monteCarlo.test.ts`,
`backupPrivacy.test.ts`, `bugs.test.ts`, shared fixtures in `helpers.ts`.

| Suite | Result |
|---|---|
| `npx vitest run tests/qa` | 146 passed, **5 failed** (all 5 are the intentional reproductions in `bugs.test.ts`) |
| `npx vitest run` (whole repo) | 306 passed, 5 failed (same 5) — all pre-existing suites green |
| `node scripts/check-privacy.mjs` | passed |
| `npx tsc --noEmit` | tests/qa type-clean; **fails in `src/ui/components/ui.tsx`** (UI in progress, see N-8) |

## Summary of findings

| ID | Severity | Finding | Reproduction | Suggested fix location |
|---|---|---|---|---|
| BUG-1 | **MAJOR** | Negative account balance is neither rejected nor clamped. Demo with brokerage = −$100k: deterministic run reports **100 % success** while total wealth at the horizon is **−$493,867**; negative balances compound as debt. | `bugs.test.ts` › BUG-1 | `buildPlanInput.ts` (sanitise/reject), `compile.ts` / `simulate.ts` (clamp ≥ 0), `summarize.ts` (success must fail if total wealth < 0) |
| BUG-2 | MINOR | Negative spending goal is treated as income: −$5,000/mo deposits $60k/yr into the portfolio. | `bugs.test.ts` › BUG-2 | `withdrawals.ts` / `compile.ts` (clamp goal ≥ 0) |
| BUG-3 | MINOR | Effective tax rate ≥ 100 % not clamped: fed 120 % ⇒ whole $1M IRA withdrawn (taxes $990k) to fund $12k spending, no warning. | `bugs.test.ts` › BUG-3 | `taxes.ts` (clamp t_ord to [0, 0.99], warn) |
| BUG-4 | MINOR | `horizonAge` NaN silently collapses the plan to 1 year ⇒ 100 % success, no warning. | `bugs.test.ts` › BUG-4 | `compile.ts` (fallback to 95 + warning) |
| BUG-5 | MINOR | Household retiring exactly at plan start (Jan birthday): `balanceAtRetirement` = Dec-31 balance after a year of growth/withdrawals ($512,400) instead of the starting $500,000. Same for "retirement already passed". | `bugs.test.ts` › BUG-5 | `run.ts` / `summarize.ts` (if no working step, use the plan-start balance) |
| MIN-6 | MINOR | `AccountSummary.balanceAtRetirement` for an ESOP is reported **after** forfeiture, so it always equals `vestedAtRetirement`; the UI cannot show how much is forfeited. (Headline balanceAtRetirement excluding unvested money is fine.) | `engineMath.test.ts` › ESOP vesting › "retire at 60 …" | `summarize.ts` / `run.ts` (report pre-forfeiture balance or add `forfeitedAtRetirement`) |
| MIN-7 | MINOR | CPI convention is mis-documented: `data/market/raw/SOURCES.md` and `returns.json.notes` say "annual-average, NOT Dec/Dec", but the values are Dec/Dec (2021 = 7.04 %, 2008 = 0.09 %, 1931 = −9.32 %; annual-average would be 4.7 %, 3.8 %, −9.0 %). The data choice is correct for calendar-year returns; only the text is wrong. | manual check; `monteCarlo.test.ts` › spot checks | `scripts/build-market-data.mjs` (notes), `data/market/raw/SOURCES.md` |
| N-1 | NOTE | 401(a)(17) cap is applied to the **employee deferral base** too: salary $400k × 6 % ⇒ $21,600 deferral (not $24,000). Defensible (plan compensation is capped for all purposes in most plans) but undocumented in the conventions. Match = 5 % × $360k = $18,000 ✓. | `engineMath.test.ts` › 401(a)(17) | document in `simulate.ts` header / registry |
| N-2 | NOTE | RMD excess / ESOP rollover go to internal accounts with a 0.05 % ER, so "reinvested" money loses 0.05 %/yr even with 0 % presets. Documented for the rollover IRA; not explicitly for the synthetic taxable account. | `engineMath.test.ts` › RMD excess | documentation only |
| N-3 | NOTE | Holdings not summing to 100 % are silently normalised (50 % usLarge ⇒ account earns 100 % usLarge); a 150 % / −50 % pair behaves the same. No warning is emitted. UI must validate (PLAN says "validated in UI"). | `edgeCases.test.ts` › holdings not summing to 100 | `compile.ts` (add a warning) |
| N-4 | NOTE | Invalid numeric inputs are sanitised silently (no NaN ever reached outputs in 26 mutated cases × deterministic + MC): NaN balance/salary/SS/pension/ER/inflation → 0 or default; SS claim age clamped to 62–70; birth month 0/13 accepted. NaN retirement age ⇒ treated as already retired (0 % success). No warnings for any of these. | `edgeCases.test.ts` › invalid inputs never produce NaN | `buildPlanInput.ts` (central validation + warnings) |
| N-5 | NOTE (privacy) | No real personal data found. No "Dennis" anywhere in the tree. `PLAN.md` lines 37–38 contain the GitHub handle `denbchess365` (repo owner; also the git author, via a GitHub noreply address). Template names "Schwab — Me/Wife", "Wife — State pension" reveal the household's brokerage and that the wife has a state pension — low sensitivity, consider generic names. | `backupPrivacy.test.ts` › privacy | `defaults.ts`, `PLAN.md` (optional) |
| N-6 | NOTE | Network: no `fetch(`, XHR, WebSocket, EventSource, `sendBeacon`, or remote imports in `src/`. Only external URLs are `verifyUrl` links in `assumptionsRegistry.ts` (irs.gov, ssa.gov, medicare.gov, healthcare.gov) — user-clicked links, not requests. Production CSP (`vite.config.ts`, injected at build): `default-src 'self'; connect-src 'self'; object-src 'none'; form-action 'none'` + `referrer no-referrer`; Workbox `runtimeCaching: []`. ✓ (Phase 2: confirm links open with `rel="noopener noreferrer"`.) | `backupPrivacy.test.ts` | — |
| N-7 | NOTE | Historical backtest says 100 % (98/98 windows) for the demo while MC says 86.9 %. Plausible (bootstrap creates sequences worse than any real window), but worth explaining in the UI. | `monteCarlo.test.ts` › sanity | registry text |
| N-8 | NOTE | `tsc --noEmit` currently fails in `src/ui/components/ui.tsx` (`JSXInternal.TargetedEvent`, input `type` string) — `npm run build` / CI will fail until fixed. | `npx tsc --noEmit` | `src/ui/components/ui.tsx` |

**Counts:** CRITICAL 0 · MAJOR 1 · MINOR 6 · NOTE 8.

## What was verified (all passing)

Engine math (deterministic, independent reference calculations):
- Compound growth $100k @ 5 % = 1.05^n every year for 40 years ($162,889.46 at yr 10); ER 7 % − 0.5 % = $106,500; weighted ER across holdings; mid-year contribution $10,246.95 and the recursion B = B·1.05 + C·√1.05 until retirement; monthly fixed = 12×; 100 % bonds.
- Match tiers at 3/5/6/10 % deferral (6k/9.5k/11k/15k); 402(g) $24,500; catch-up 50+ $8,000 (age 55; not at 49; off when disabled); super catch-up $11,250 at 60, 61, 63 and **not** at 59 or 64; 401(a)(17) match on $360k; 415(c) $72,000 cap; IRA $7,500 (+$1,100 at 50+); salary growth; limits beyond the table = 24,500 × 1.03^t rounded down to $500 (25,000; 25,500; 26,500 …).
- ESOP 7-yr graded: unvested-now = whole balance at 0 yrs; retire at 58/59/60/61/62 → 0/20/40/60/80 % vested, unvested forfeited at separation; 9 yrs → 100 %.
- RMD: born 1953 $265k ÷ 26.5 = $10,000, then ÷ 25.5, ÷ 24.6 of prior year-end; born 1959 → first RMD 2032 (73); born 1960 → 2035 (75, ÷ 24.6); Roth IRA no RMD; RMD forced even with taxable funds; excess reinvested net of t_ord.
- Uniform Lifetime Table seed vs my transcription of the official IRS 2022+ table (ages 72–120): **no mismatch**. RMD start-age table ✓. IRS 2025/2026 seeds = PLAN §5.7 ✓ (Roth catch-up wage threshold 145k/150k). Part B seed $202.90 ✓.
- Inflation: $5,000/mo @ 3 % → $6,719.58 at yr 10, real 5,000; real balance = nominal / 1.03^(t+1) every year; balanceAtRetirement real = nominal / CPI.
- Social Security (FRA 67, PIA 2,000): 62→1,400, 63→1,500, 64→1,600, 65→1,733.33, 66→1,866.67, 67→2,000, 67.5→2,080, 68→2,160, 70→2,480. FRA by birth year: 1954 (66) 75 %, 1955 (66+2) 74.17 %, 1959 (66+10) 70.83 %, 1960 70 %; 1954 at 70 = 132 %. Spousal at FRA 600 → 1,000; spousal at 62 → 680; spousal waits for worker's claim; disabled → own only; COLA with CPI.
- Pension formula 40,000 → 36,000 (survivor) → 36,720 (COLA); real = nominal / CPI; estimate method starts at start age.
- Taxes: pre-tax gross 37,500 for net 30,000 @ 20 %; Roth untaxed; taxable 30,000/0.925; 10 % penalty < 59½ (gross 30,000/0.7) + warning; SS taxed at 85 % × t_ord.
- Withdrawal order taxable → pre-tax → Roth, exact balances year by year; % of portfolio strategy (4 % of start-of-year balance).
- Healthcare per person: retire at 58 / spouse 4 yrs younger: 0 → 12k → 24k → 13.2k (one on Medicare) → 2.4k; HC inflation 5 % independent of CPI.
- Success/depletion: huge balance 100 %/null; zero balance 0 % and depletion at 67 (first retired step); §5.12 #15 depletion at 70, shortfall from yr 5; pension-only household 100 % / shortfall = gap.
- Glide path: target year in the past → 30 % equity (4.4 %); ≥ 25 yrs → 90 % (9.2 %); at target ≈ 50 %.

Edge cases: retire before 65, zero balances everywhere, fresh `emptyStore`, 100 % bonds (MC + historical), retirement passed / equal to now, horizon 120, spouse 45 yrs younger (me reaches 140), spending 0, holdings ≠ 100 %, empty holdings (balanced mix, 0.05 % ER), all accounts archived, past target-date fund, 26 invalid-input mutations — no NaN/Infinity anywhere in fan, income, ages or balance percentiles.

Monte Carlo / historical (fixture `ReturnsFile` via `loadMarket`):
- Stocks = x, bonds = −x per year ⇒ a 50/50 account stays exactly flat in every sim (whole years drawn together) ✓; each 1-yr outcome is one of the fixture years ✓; 2-year blocks are consecutive (alternating +100 %/−50 % ⇒ exactly flat every second year) ✓; `fullDataOnly` never draws proxied years ✓.
- Historical: windows = number of data years (10); each window's end balance = product of circularly wrapped returns starting at its own year ✓; best/worst consistent ✓.
- Real data: same seed identical, different seed differs; p10 ≤ p25 ≤ p50 ≤ p75 ≤ p90 every year (nominal & real); 1k vs 5k sims within ±5 pts / ±10 %; more contribution ⇒ ≥ median & success; higher spending ⇒ ≤ success (5k…12k); real ≤ nominal; SS at 62 < SS at 70 lifetime (horizon 95); deterministic sustainable income is exactly the break-even goal.

## Headline outputs — `demoStore()` with the real bundled data (seed 42)

| Metric | Value |
|---|---|
| Deterministic (moderate preset, 2.5 % infl.) | success 100 %, balance at retirement **$1.76M** today's $, end (age 95) $0.79M today's $ |
| Monte Carlo 5,000 sims | success **86.9 %**; balance at retirement (today's $) p10 $1.17M · p50 **$2.21M** · p90 $4.16M; depletion age p10 = 93 |
| Historical | 98 windows, success 100 %; worst start 2000, best start 1980 |
| Sustainable income (MC, 1,000 sims, 90 % target) | **$6,539/mo** (goal is $7,000 → consistent with 86.9 % < 90 %) |
| Performance | 5,000-sim MC = **≈ 425 ms** in Node (budget < 3 s) ✓ |

## Data (`data/market/returns.json`)
1928–2025, 98 years, 7 series, no gaps, no null/NaN. Spot checks: 1931 S&P −43.8 %; 2008 S&P −36.6 %, 10-yr T-bond +20.1 %, CPI +0.09 %; 2022 S&P −18.0 %, T-bond −17.8 %, CPI +6.45 %. Intl proxied by S&P 1928–1974 (flagged; MC raises a warning). See MIN-7 for the CPI labelling.

## Backup
Export (demo + scenario + snapshot + passcode) → JSON → `parseBackup` → `importBackup` into a fresh fake-IndexedDB → `loadStoreSnapshot` deep-equals the original minus `meta.passcode`; `schemaVersion` present; exported text contains no `passcode`/`hashB64`/`saltB64`; newer schema / non-backup / invalid JSON rejected. `.gitignore` covers `*.retirement-backup.json`, `*.retirement-backup*.json`, `retirement-backup-*.json`, `local/` (confirmed with `git check-ignore`).

## Not covered in phase 1
Screens, offline/PWA checklist, iPhone-viewport screenshots, worker cancellation under load, guardrails strategy beyond the engine's own tests, ESOP diversification/installments, state refund of contributions, What-If overrides end to end.
