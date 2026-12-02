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
| BUG-1 | **MAJOR** — **FIXED** (phase 2: `bugs.test.ts` passes) | Negative account balance is neither rejected nor clamped. Demo with brokerage = −$100k: deterministic run reports **100 % success** while total wealth at the horizon is **−$493,867**; negative balances compound as debt. | `bugs.test.ts` › BUG-1 | `buildPlanInput.ts` (sanitise/reject), `compile.ts` / `simulate.ts` (clamp ≥ 0), `summarize.ts` (success must fail if total wealth < 0) |
| BUG-2 | MINOR — **FIXED** (phase 2: `bugs.test.ts` passes) | Negative spending goal is treated as income: −$5,000/mo deposits $60k/yr into the portfolio. | `bugs.test.ts` › BUG-2 | `withdrawals.ts` / `compile.ts` (clamp goal ≥ 0) |
| BUG-3 | MINOR — **FIXED** (phase 2: `bugs.test.ts` passes) | Effective tax rate ≥ 100 % not clamped: fed 120 % ⇒ whole $1M IRA withdrawn (taxes $990k) to fund $12k spending, no warning. | `bugs.test.ts` › BUG-3 | `taxes.ts` (clamp t_ord to [0, 0.99], warn) |
| BUG-4 | MINOR — **FIXED** (phase 2: `bugs.test.ts` passes) | `horizonAge` NaN silently collapses the plan to 1 year ⇒ 100 % success, no warning. | `bugs.test.ts` › BUG-4 | `compile.ts` (fallback to 95 + warning) |
| BUG-5 | MINOR — **FIXED** (phase 2: `bugs.test.ts` passes) | Household retiring exactly at plan start (Jan birthday): `balanceAtRetirement` = Dec-31 balance after a year of growth/withdrawals ($512,400) instead of the starting $500,000. Same for "retirement already passed". | `bugs.test.ts` › BUG-5 | `run.ts` / `summarize.ts` (if no working step, use the plan-start balance) |
| MIN-6 | MINOR | `AccountSummary.balanceAtRetirement` for an ESOP is reported **after** forfeiture, so it always equals `vestedAtRetirement`; the UI cannot show how much is forfeited. (Headline balanceAtRetirement excluding unvested money is fine.) | `engineMath.test.ts` › ESOP vesting › "retire at 60 …" | `summarize.ts` / `run.ts` (report pre-forfeiture balance or add `forfeitedAtRetirement`) |
| MIN-7 | MINOR | CPI convention is mis-documented: `data/market/raw/SOURCES.md` and `returns.json.notes` say "annual-average, NOT Dec/Dec", but the values are Dec/Dec (2021 = 7.04 %, 2008 = 0.09 %, 1931 = −9.32 %; annual-average would be 4.7 %, 3.8 %, −9.0 %). The data choice is correct for calendar-year returns; only the text is wrong. | manual check; `monteCarlo.test.ts` › spot checks | `scripts/build-market-data.mjs` (notes), `data/market/raw/SOURCES.md` |
| N-1 | NOTE | 401(a)(17) cap is applied to the **employee deferral base** too: salary $400k × 6 % ⇒ $21,600 deferral (not $24,000). Defensible (plan compensation is capped for all purposes in most plans) but undocumented in the conventions. Match = 5 % × $360k = $18,000 ✓. | `engineMath.test.ts` › 401(a)(17) | document in `simulate.ts` header / registry |
| N-2 | NOTE | RMD excess / ESOP rollover go to internal accounts with a 0.05 % ER, so "reinvested" money loses 0.05 %/yr even with 0 % presets. Documented for the rollover IRA; not explicitly for the synthetic taxable account. | `engineMath.test.ts` › RMD excess | documentation only |
| N-3 | NOTE | Holdings not summing to 100 % are silently normalised (50 % usLarge ⇒ account earns 100 % usLarge); a 150 % / −50 % pair behaves the same. No warning is emitted. UI must validate (PLAN says "validated in UI"). | `edgeCases.test.ts` › holdings not summing to 100 | `compile.ts` (add a warning) |
| N-4 | NOTE | Invalid numeric inputs are sanitised silently (no NaN ever reached outputs in 26 mutated cases × deterministic + MC): NaN balance/salary/SS/pension/ER/inflation → 0 or default; SS claim age clamped to 62–70; birth month 0/13 accepted. NaN retirement age ⇒ treated as already retired (0 % success). No warnings for any of these. | `edgeCases.test.ts` › invalid inputs never produce NaN | `buildPlanInput.ts` (central validation + warnings) |
| N-5 | NOTE (privacy) | No real personal data found. No "Dennis" anywhere in the tree. `PLAN.md` lines 37–38 contain the GitHub handle `denbchess365` (repo owner; also the git author, via a GitHub noreply address). Template names "Schwab — Me/Wife", "Wife — State pension" reveal the household's brokerage and that the wife has a state pension — low sensitivity, consider generic names. | `backupPrivacy.test.ts` › privacy | `defaults.ts`, `PLAN.md` (optional) |
| N-6 | NOTE | Network: no `fetch(`, XHR, WebSocket, EventSource, `sendBeacon`, or remote imports in `src/`. Only external URLs are `verifyUrl` links in `assumptionsRegistry.ts` (irs.gov, ssa.gov, medicare.gov, healthcare.gov) — user-clicked links, not requests. Production CSP (`vite.config.ts`, injected at build): `default-src 'self'; connect-src 'self'; object-src 'none'; form-action 'none'` + `referrer no-referrer`; Workbox `runtimeCaching: []`. ✓ (Phase 2: confirm links open with `rel="noopener noreferrer"`.) | `backupPrivacy.test.ts` | — |
| N-7 | NOTE | Historical backtest says 100 % (98/98 windows) for the demo while MC says 86.9 %. Plausible (bootstrap creates sequences worse than any real window), but worth explaining in the UI. | `monteCarlo.test.ts` › sanity | registry text |
| N-8 | NOTE — **RESOLVED** (phase 2: `tsc --noEmit` clean) | `tsc --noEmit` currently fails in `src/ui/components/ui.tsx` (`JSXInternal.TargetedEvent`, input `type` string) — `npm run build` / CI will fail until fixed. | `npx tsc --noEmit` | `src/ui/components/ui.tsx` |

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

---

# QA Report — Phase 2 (end-to-end in a real browser, PWA/offline, a11y, privacy)

Method: `npx vite build` + `npx vite preview --port 4173`, driven by Playwright Chromium (390×844 and 375×812,
deviceScaleFactor 1, persistent profiles so IndexedDB / service worker survive reloads). All typed values were
made-up test numbers ("TestA"/"TestB" household, round balances) and live only in the throw-away browser
profiles in the scratchpad — nothing was written to the repo (grep for the test names finds nothing;
`scripts/check-privacy.mjs` passes). Playwright scripts are kept outside the repo. `dist/` was deleted afterwards.
Every session recorded console errors/warnings, page errors, failed requests, HTTP ≥ 400 and every
non-same-origin request: **0 / 0 / 0 / 0 / 0** across all runs (onboarding, What-If, scenarios, backup,
offline, edge cases, passcode, layout).

| Suite | Result |
|---|---|
| `npx vitest run` | 349 passed, **2 failed** — both are the intentional phase-2 reproductions in `tests/qa/phase2.test.ts` (P2-3, P2-4). All phase-1 repros in `bugs.test.ts` now pass. |
| `npx tsc --noEmit` | clean (exit 0) |
| `node scripts/check-privacy.mjs` | passed |

## Definition-of-done checklist

| # | Item | Result |
|---|---|---|
| 1 | Empty store → onboarding → fill 5 templates (state DC $17k; Schwab Me with 60/40 holdings incl. ticker/ER; Schwab Wife $500/mo fixed; ESOP 7-yr graded, service start 2026-01-01 → "0 % vested, 0.9 yrs", $40k shown as unvested on dashboard; 401(k) 6 % with 100 %-of-4 % + 50 %-of-next-2 % → UI "$4,750/yr — the full match" ✓) + wife formula pension (60k × 25 × 1.8 %, COLA 2 %, survivor 10 % → $24,300/yr ✓) + both SS (62/FRA/70) with claim ages + spending goal | **PASS** — dashboard shows MC probability (50 %, "At risk", 5,000 sims), balance-at-retirement p10/p50/p90 and the percentile fan chart (uPlot canvas + text summary). All "Fill me in" badges cleared. |
| 2 | What-If slider latency (≤ ~1 s) | **PASS** — see timings below |
| 3 | 2–3 named scenarios, compare vs baseline, Δ signs | **PASS** — Retire 58: 46 % (−4.3 pts, −$45K at retirement, −$102/mo sustainable); 401(k) 10 %: 57 % (+6.1 pts, +$58K, +$122/mo); spend $5,000: 91 % (+40.5 pts, sustainable ±$0). "+1 %" card: 50.5 → 52.1 % (+1.6 pts), +$15K, +$41/mo. All signs sensible. |
| 4 | Export → reset all → import via file chooser; full round-trip | **PASS** — file `2026-12-02.retirement-backup.json`; contains no passcode; after Reset-all + import, a full IndexedDB dump (all 5 stores: household, healthcare incl. edited premium/inflation, assumptions incl. IRS 2026 402(g)=24,600 + verified, meta, 5 accounts with holdings/match/ESOP, 3 income streams, 3 scenarios, 10 snapshots) is **deep-equal** to the pre-export dump (0 differences). See P2-1 for the first-run caveat. |
| 5 | Offline / PWA | **PASS** — SW activated & controlling; precache 21 URLs; offline reload works incl. deep link `#/whatif`; every tab renders offline; MC / Historical / Fixed runs offline; account edit saved; export downloads offline. CSP meta present in built `index.html` (`default-src 'self'; connect-src 'self'; …`). Manifest: name, start_url `./`, scope `./`, display `standalone`, icons 192/512/maskable-512 — valid PNGs of exactly the declared size; apple-touch-icon 180×180 and all 11 splash PNGs exist with the sizes in their names (no 404 in the build or at runtime). Zero non-same-origin requests in the whole session. External links (`verifyUrl`, irs.gov, sources) all have `rel="noopener noreferrer"` (phase-1 N-6 follow-up ✓). |
| 6 | Edge cases | **PASS with minor issues** — see below |
| 7 | Accessibility quick pass | **PASS with notes** — every input/select/textarea on all 6 screens, the account editor (ESOP + 401(k), all `<details>` opened) and the balance sheet has an accessible name; tab bar is `role=tablist` / `role=tab` with `aria-selected`; sheets trap focus (150 Tab + 10 Shift+Tab presses never left the dialog), close on Escape and return focus to the opener; dashboard success uses text ("On track / Borderline / At risk") besides colour. See P2-7/P2-8. |
| 8 | Privacy | **PASS** — check-privacy passes; test values not in any repo file; no `*.retirement-backup*.json` in the tree. |
| 9 | vitest + tsc | **PASS** (only the 2 new intentional repros fail) |

### What-If timings (production build, Chromium, 500 preview sims / 5,000 full sims)

| Interaction | Preview result | Full result |
|---|---|---|
| Mouse drag 401(k) % (10 moves over 600 ms, hold 1.2 s, release) | 191 ms after the last pointer move (first preview 772 ms after drag start — see P2-5) | **282 ms** after release (engine 283 ms) |
| Mouse drag spending goal | 152 ms after last move (735 ms after start) | **177 ms** after release |
| Keyboard ArrowRight ×1 (commits immediately) | — | **173 ms** |
| Keyboard ArrowRight ×5 rapid | — | settles **225 ms** after last key |

### Edge cases verified (demo profile + own data)

- Retire both at 55: Income readout for 2032 (ages 58/56) shows healthcare $28K/yr pre-Medicare; success drops 86 % → 14 %; notes list the 59½ penalty warning.
- Real ↔ nominal: success identical (86 %); balance at retirement $2.10M real vs $3.08M nominal (×1.47 over 13 yrs ≈ 3 %/yr), fan summary changes consistently.
- Historical: 98 start years, 100 %, best/median/worst table; Fixed: "Lasts to horizon", "Never".
- 100 % bonds (What-If override, 0 % stocks): 14 % → 1 %, median at retirement −$77K.
- Holdings ≠ 100: alert "Holdings must add up to 100% (now 90.00%) before saving", status "Total 90% — must be 100%", **Save disabled**; 150 % rejected by the field (max 100).
- Invalid numbers (Balance, spending goal): `-5`, empty, `abc`, whitespace → `aria-invalid=true` + "Enter a number ≥ 0." and nothing stored; `1,234.5`, `$2,000`, `1e3` accepted (parsed). Cancel with edits asks "Discard changes?"; stored data unchanged.
- Delete account with snapshots: confirm says "…and its 1 balance snapshot"; account and its snapshots removed; History renders without "(deleted)" orphans.
- All balances 0 (via "Update all balances"): 0 %, no NaN/Infinity/undefined anywhere. All accounts archived (pension/SS-only): 0 %, What-If/History render, no NaN.
- Passcode: < 4 chars and mismatch rejected with messages; set → stored as PBKDF2 hash → reload shows lock screen (focus in field, no $ figures visible) → wrong code "Wrong passcode." → right code unlocks → remove → reload opens directly, hash gone from meta.
- 375 px with an 88-char account name, $987,654,321,098 balance, 50-char display name and $12.3B salary: no horizontal page overflow on any screen or the editor (names ellipsize/wrap). See P2-4 for number formatting.
- Backup reminder: lastExportAt today / 22 / 30 days → hidden; 31 / 62 days → "Last backup Oct 1, 2026…" banner; Snooze sets `backupReminderSnoozedUntil` = today + 7 and hides it. Hidden for DEMO households by design.

## Phase 2 findings

| ID | Severity | Finding | Reproduction | Expected vs actual | Suggested file |
|---|---|---|---|---|---|
| P2-1 | MINOR | **No way to restore a backup on first run / after reset.** The onboarding sheet is modal (no working close) and offers only "Load demo data" / "Get started"; Settings → Import backup is unreachable until onboarding is completed with throw-away values. On a new phone this is the main restore path. | Settings → Reset all data → Erase everything → try to reach "Import backup…" | Expected a "Restore from backup…" button on the Welcome step. Actual: must fake the household first (import then overwrites it, so data is fine). | `src/ui/screens/Onboarding.tsx` (add import button reusing `BackupForm`'s `onFile` from `Settings.tsx`) |
| P2-2 | MINOR | **Social Security "Claim at age" slider loses keyboard steps.** Each arrow press fires `change` → `saveIncomeStream`; when the store updates, `useEffect(() => setClaim(ss.claimAge), [ss.claimAge])` resets the controlled value to an older saved value while later presses are still arriving. | Income → focus "Claim at age" → Home → press ArrowRight 12× quickly | Expected 62 → 63. Actual (3 trials): 62.58, 63, 62.92 stored (in the onboarding run 67 → 67.25 instead of 68). Slow presses work. | `src/ui/screens/Income.tsx` `SocialSecurityCard` (debounce the commit, or don't resync `claim` from props while the slider has focus / a save is pending) |
| P2-3 | MINOR | **Backup nag appears for a brand-new, empty household.** `storeHasData` counts any non-SS income stream, and the empty store's template "Wife — State pension" ($0 estimate) qualifies, so "You have never exported a backup" shows right after onboarding before anything is entered. | `tests/qa/phase2.test.ts` › P2-3 | Expected `storeHasData(emptyStore())` false. Actual true. | `src/storage/backup.ts` `storeHasData` (ignore pensions whose amount is 0 / template streams) |
| P2-4 | MINOR | **Amounts ≥ $1 trillion render as "$1024B"; fan-chart y-axis labels like "$20000B" are clipped at the left edge** (the "$" is cut off at 375 px). Only reachable with absurd inputs, but there is no upper bound on balance/salary fields either. | `tests/qa/phase2.test.ts` › P2-4; screenshot `s8-375-dashboard.png` | Expected "$1.02T" / short axis labels (or a max on money fields). | `src/ui/format.ts` `moneyCompact`; optionally `max` on `NumField`s in `AccountEdit.tsx`/`Settings.tsx` |
| P2-5 | NOTE | What-If preview only updates when the pointer pauses: the 120 ms debounce restarts on every `input`, so during a continuous drag nothing updates (first preview 735–772 ms after drag start). Still within the ≤ 1 s budget; a throttle (leading + trailing) would give live feedback while dragging. | Drag a What-If slider continuously | — | `src/ui/screens/WhatIf.tsx` (`previewSoon`), `src/worker/client.ts` `debounce` |
| P2-6 | NOTE | Fan chart: the "Retire" marker sits at the first spouse's retirement (2037) while the KPI and summary say "Balance at retirement (2038)"; and the 90th-percentile band is cut flat at the top of the plot with no indication the y-range is capped. | Own-data dashboard, screenshot `s1-dashboard-full.png` | Label the marker per person / align with KPI year; indicate clipping. | `src/ui/components/charts.tsx` `FanChart` |
| P2-7 | NOTE | Onboarding sheet renders a "Close setup" (✕) button that does nothing (and Escape does nothing) — intentional "must choose", but a dead control. | Fresh store → Welcome sheet → click ✕ | Hide the close button when `onClose` is a no-op. | `src/ui/components/ui.tsx` `Sheet` (optional `dismissible`), `Onboarding.tsx` |
| P2-8 | NOTE (a11y) | What-If "Success" figure signals target attainment by colour only (green/amber/red), unlike the dashboard which adds "On track / Borderline / At risk". | What-If tab | Add the `StatusLabel` text. | `src/ui/screens/WhatIf.tsx` `ResultsCard` |
| P2-9 | NOTE | Scenario description shows "spend $5000/mo" (no thousands separator; elsewhere "$5,000"). | Save a spending scenario | Use `money()`. | `src/ui/whatif.ts` `describeOverrides` |
| P2-10 | NOTE | Workbox precache list contains the 3 manifest icons and `manifest.webmanifest` twice (25 entries, 21 unique). Harmless (same revision), but `includeManifestIcons: false` or narrowing `globPatterns` removes the duplicates. | `dist/sw.js` | — | `vite.config.ts` |

**Phase 2 counts:** CRITICAL 0 · MAJOR 0 · MINOR 4 · NOTE 6.
Phase-1 status: BUG-1…BUG-5 **FIXED** (`bugs.test.ts` green), N-8 resolved (`tsc` clean); MIN-6, MIN-7 and NOTES N-1…N-7 not re-checked (engine/data internals out of phase-2 scope).

New tests: `tests/qa/phase2.test.ts` — backup-reminder boundaries (30 vs 31 days, snooze), backup file-name pattern, export→parse deep-equality with IRS/healthcare/scenario edits, 401(k) match $4,750; plus the P2-3 and P2-4 reproductions (expected to fail until fixed).
