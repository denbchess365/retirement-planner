// Assumption explanations (PLAN.md §3, §5). Every assumption the UI shows is rendered with an
// <AssumptionChip id="..."> that opens a sheet with this text. Pure data: no DOM, no Preact.
// tests/ui/registry.test.ts checks that every chip id used under src/ui exists here.

export interface AssumptionInfo {
  label: string;
  explanation: string;
  /** Where the default / rule comes from. */
  source: string;
  /** What the shipped default is and whether the user must check it. */
  defaultNote: string;
  verifyUrl?: string;
}

const IRS = 'https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-401k-and-profit-sharing-plan-contribution-limits';
const SSA = 'https://www.ssa.gov/benefits/retirement/planner/agereduction.html';
const MEDICARE = 'https://www.medicare.gov/basics/costs/medicare-costs';

export const ASSUMPTIONS: Record<string, AssumptionInfo> = {
  // ------------------------------------------------------------ methods
  'method': {
    label: 'Projection method',
    explanation:
      'Monte Carlo replays thousands of possible futures built from randomly drawn historical years. Historical runs your plan through every actual start year since 1928. Fixed returns uses one constant return per asset class and a fixed inflation rate — easy to reason about, but it hides sequence-of-returns risk.',
    source: 'PLAN §5.3. Market data: Damodaran (NYU Stern) and Kenneth French Data Library, 1928 onward.',
    defaultNote: 'Default: Monte Carlo with 5,000 simulations.',
  },
  'method.monteCarlo': {
    label: 'Monte Carlo (bootstrap)',
    explanation:
      'Each simulation draws whole calendar years from history with replacement — all asset classes and inflation from the same year together, so their real-world correlations are kept. A fixed random seed makes results repeatable; changing a plan input and re-running uses the same random years ("common random numbers"), so differences reflect your change, not noise.',
    source: 'Bootstrap resampling of annual returns 1928–latest (Damodaran, French).',
    defaultNote: 'Default 5,000 simulations, seed 42, 1-year blocks.',
  },
  'method.historical': {
    label: 'Historical backtest',
    explanation:
      'Your plan is run once for every historical start year: year 1 uses that year\'s actual returns and inflation, year 2 the next year, and so on. Windows that run past the last year of data wrap around to 1928 — the app tells you how many needed no wrap. Best / median / worst start years are listed. Expect a higher success rate than Monte Carlo: history has only about 100 overlapping windows, while Monte Carlo reshuffles the same years into thousands of new sequences, including bad-years-in-a-row runs worse than any that actually happened. Both are useful; Monte Carlo is the more cautious figure.',
    source: 'Same dataset as Monte Carlo.',
    defaultNote: 'One run per start year in the data.',
  },
  'method.deterministic': {
    label: 'Fixed returns',
    explanation:
      'A single path: every asset class earns its preset return every year and inflation is constant. Success is either 100% (never runs short) or 0%. Useful for understanding mechanics; it overstates certainty.',
    source: 'Return preset table and inflation assumption in Settings.',
    defaultNote: 'Moderate preset, 2.5% inflation.',
  },
  'returns.presets': {
    label: 'Return presets',
    explanation:
      'Expected nominal compound returns per asset class, used only by the Fixed-returns method. "Moderate" is roughly long-run US history minus 2.5–4 points for today\'s higher valuations and lower yields, in line with published 10–20-year capital-market assumptions. Conservative ≈ moderate − 1.5 (stocks) / − 1 (bonds); optimistic ≈ + 1.5 / + 0.5. Historical and Monte Carlo use the actual return series instead.',
    source: 'Long-run data (Damodaran, French) and public 2024–2026 capital-market assumptions (Vanguard, BlackRock, JPMorgan LTCMA ranges).',
    defaultNote: 'Moderate: US large 7%, small 7.5%, intl 7%, EM 7.5%, bonds 4.5%, TIPS 4%, cash 3%.',
  },
  'proxies': {
    label: 'Asset-class data proxies',
    explanation:
      'US large cap = S&P 500 total return. US small cap = French bottom-quintile size portfolio. International developed = French EAFE-country index (before 1975 it is proxied by the S&P 500). Emerging markets = the international series (no free long EM history). US bonds = 50% 10-year Treasury + 50% Baa corporate. TIPS ≈ 3-month T-bills (TIPS only exist since 1997). Cash = 3-month T-bills. Target-date funds = the glide-path mix of the above.',
    source: 'Damodaran histretSP; Kenneth R. French Data Library. MSCI indices are not used (licensed).',
    defaultNote: 'Set "bootstrap era" to "full data only" to exclude proxied years from Monte Carlo.',
  },
  'expenseRatio': {
    label: 'Expense ratio',
    explanation:
      'The fund\'s annual fee, in percent. It is subtracted from the asset-class return every year in every method. A fund\'s own past returns are never used for projections.',
    source: 'Your fund fact sheet.',
    defaultNote: 'You enter it per holding.',
  },
  'fundReturns': {
    label: 'Fund past returns (display only)',
    explanation:
      'Optional: type in your fund\'s annual or trailing returns to see how it compared with its asset class\'s historical series over the same years. This is for your information only — projections always use the asset-class model minus the expense ratio, never a fund\'s own past.',
    source: 'You type them in; nothing is fetched.',
    defaultNote: 'Empty.',
  },
  'glidePath': {
    label: 'Target-date glide path',
    explanation:
      'Target-date funds are modelled with a generic, industry-typical approximation: 90% stocks 25+ years before the target year, falling linearly to 50% at the target and 30% seven years after, then flat. Stocks split 60% US / 40% international; bonds 80% US bonds / 20% TIPS (rising to 30% TIPS at the target); 5% cash after the target. Your fund\'s actual path may differ.',
    source: 'Generic approximation of large fund families\' published glide paths (PLAN §5.4).',
    defaultNote: 'Points: 25 yrs → 90%, 0 → 50%, −7 → 30%.',
  },
  'inflation': {
    label: 'Inflation',
    explanation:
      'Used only by the Fixed-returns method. Historical and Monte Carlo use the actual CPI of each simulated year. "Today\'s dollars" values are divided by the path\'s cumulative inflation.',
    source: 'Fed 2% target plus a margin; CPI-U averaged about 3% since 1928 (FRED CPIAUCNS).',
    defaultNote: 'Default 2.5%/yr.',
  },
  'healthcareInflation': {
    label: 'Healthcare inflation',
    explanation:
      'Healthcare costs grow at their own rate, the same in every method (not tied to the simulated CPI). Medical cost trend has historically run about 1.5–2 points above general inflation.',
    source: 'Historical medical-cost trend (CMS National Health Expenditure data).',
    defaultNote: 'Default 5.0%/yr.',
  },
  'bootstrap.blockYears': {
    label: 'Bootstrap block length',
    explanation:
      '1 = each simulated year is drawn independently. 2–10 draws runs of consecutive historical years, which keeps multi-year patterns such as persistent inflation or long bear markets.',
    source: 'Standard block-bootstrap technique.',
    defaultNote: 'Default 1 year.',
  },
  'bootstrap.era': {
    label: 'Bootstrap era',
    explanation: '"All years" draws from 1928 onward. "Full data only" excludes years where any series is a proxy (e.g. international before 1975).',
    source: 'Market data notes.',
    defaultNote: 'Default: all years.',
  },
  'simCount': {
    label: 'Number of simulations',
    explanation: 'More simulations give a more stable success rate but take longer. The What-If screen uses the smaller preview count while you drag a slider (marked "≈"), then the full count when you let go.',
    source: 'PLAN §5.11 performance budget.',
    defaultNote: 'Default 5,000 full / 500 preview.',
  },
  'seed': {
    label: 'Random seed',
    explanation: 'The starting number of the random generator. Same seed ⇒ same simulated years ⇒ identical results for identical inputs. Change it to see how much results move from sampling alone.',
    source: 'sfc32 pseudo-random generator.',
    defaultNote: 'Default 42.',
  },

  // ------------------------------------------------------------ outputs
  'success': {
    label: 'Probability of success',
    explanation:
      'Share of simulated futures in which every year through the horizon is fully paid — spending, healthcare and taxes — with no shortfall. For the % of portfolio and guardrails strategies, a path also fails if real spending ever drops below the failure floor (default 75% of your goal). Both spouses are assumed alive to the horizon (survivor modelling is a later item).',
    source: 'PLAN §5.5.',
    defaultNote: 'Horizon: younger spouse age 95. Target 90%.',
  },
  'balanceAtRetirement': {
    label: 'Balance at retirement',
    explanation:
      'Total of all active accounts at the end of the last year in which the later-retiring spouse still works. The band shows the 10th to 90th percentile of simulated outcomes; the middle number is the median.',
    source: 'Engine output.',
    defaultNote: 'Shown in today\'s or future dollars per the Real / Nominal toggle.',
  },
  'sustainableIncome': {
    label: 'Sustainable monthly income',
    explanation:
      'The highest monthly spending (today\'s dollars, rising with inflation) whose success rate meets your target. Found by bisection using the same random years for every try (1,000 simulations). With fixed returns it is the spending that just lasts to the horizon.',
    source: 'PLAN §5.9.',
    defaultNote: 'Success target default 90%.',
  },
  'depletionAge': {
    label: 'Age money runs out',
    explanation: 'Your age in the year the portfolio first cannot cover the need. "Bad scenarios" = the 10th percentile (1 in 10 futures are worse) and the single worst simulated path.',
    source: 'Engine output.',
    defaultNote: '"Never" means the money lasted to the horizon.',
  },
  'fanChart': {
    label: 'Balance range over time',
    explanation: 'Dark band: middle 50% of outcomes (25th–75th percentile). Light band: 10th–90th percentile. Line: median. The vertical line marks the later spouse\'s retirement.',
    source: 'Engine output.',
    defaultNote: '',
  },
  'realNominal': {
    label: 'Real vs nominal dollars',
    explanation:
      'Real (today\'s $) divides every future amount by the cumulative inflation of that simulated path, so $1 means what $1 buys today. Nominal shows the actual future dollar amounts. Inputs labelled "today\'s $" are always entered in plan-start dollars.',
    source: 'PLAN §5.8.',
    defaultNote: 'Default: real.',
  },
  'horizon': {
    label: 'Planning horizon',
    explanation: 'The plan runs to December 31 of the year the younger spouse reaches this age.',
    source: 'Common planning practice (longevity tables put a meaningful chance of one spouse reaching 95).',
    defaultNote: 'Default 95.',
  },
  'targetSuccess': {
    label: 'Success target',
    explanation: 'The success rate the sustainable-income search aims for.',
    source: 'PLAN §11 Q7.',
    defaultNote: 'Default 90%.',
  },
  'staleBalance': {
    label: 'Stale balances',
    explanation: 'The projection starts from the latest as-of date among your balances. Older balances are used as-is, which understates (or overstates) where you really are. Update balances older than 90 days.',
    source: 'PLAN §5.1.',
    defaultNote: 'Warning after 90 days.',
  },
  'planStart': {
    label: 'Plan start',
    explanation: 'The projection starts in the month of the most recent balance date. The first year is pro-rated to December 31.',
    source: 'Modelling conventions (src/engine/simulate.ts).',
    defaultNote: '',
  },
  'commonRandomNumbers': {
    label: 'Common random numbers',
    explanation: 'Scenario comparisons run baseline and every scenario with the same seed, so each sees the same simulated market years. The difference then reflects your change rather than random noise.',
    source: 'Standard variance-reduction technique (PLAN §6).',
    defaultNote: '',
  },

  // ------------------------------------------------------------ withdrawals & taxes
  'spendingGoal': {
    label: 'Spending goal',
    explanation: 'Monthly living expenses in retirement in today\'s dollars, excluding healthcare and taxes (those are added separately). Spending starts when the later spouse retires; before that, living costs are assumed to be paid from salary.',
    source: 'Your budget.',
    defaultNote: 'No default — enter yours.',
  },
  'withdrawal.strategy': {
    label: 'Withdrawal strategy',
    explanation:
      'Fixed real: spend your goal every year, rising with inflation. % of portfolio: spend a fixed % of the start-of-year balance (income varies). Guardrails: start at your goal, then cut 10% when the withdrawal rate drifts 20% above where it started, raise 10% when it drifts 20% below; optionally skip the inflation raise after a losing year; never below the floor; cuts are disabled in the final 15 years.',
    source: 'Guyton-Klinger guardrails, simplified (PLAN §5.5).',
    defaultNote: 'Default fixed real.',
  },
  'guardrails': {
    label: 'Guardrail settings',
    explanation: 'Upper / lower guardrail: how far (in %) the current withdrawal rate may drift from the initial rate before an adjustment. Adjustment: size of each cut or raise. Floor: spending never drops below this % of your goal. Disable cuts in the last N years of the horizon.',
    source: 'Guyton & Klinger (2006), simplified.',
    defaultNote: '20% / 20% / 10%, floor 75%, last 15 yrs.',
  },
  'failureFloor': {
    label: 'Failure floor',
    explanation: 'For % of portfolio and guardrails: a path counts as a failure if real spending ever drops below this share of your goal.',
    source: 'PLAN §5.5.',
    defaultNote: 'Default 75%.',
  },
  'withdrawal.order': {
    label: 'Withdrawal order',
    explanation: 'Which tax buckets pay for spending first. The HSA always pays healthcare first (tax-free). Required minimum distributions are taken regardless of order. Within a bucket, accounts are drawn in proportion to their balance.',
    source: 'Conventional taxable → tax-deferred → Roth ordering.',
    defaultNote: 'Taxable, pre-tax, Roth.',
  },
  'taxes.effective': {
    label: 'Effective tax rates',
    explanation: 'Simple effective (average) federal + state rates, not brackets. Pre-tax withdrawals are grossed up: to net $30,000 at 20% you withdraw $37,500. Use the total tax ÷ total income from your last return as a starting point.',
    source: 'PLAN §5.6 (brackets are a later item).',
    defaultNote: 'Federal 12%, state 4%.',
  },
  'taxes.ltcg': {
    label: 'Capital-gains rate',
    explanation: 'Applied to the gain portion of withdrawals from taxable accounts.',
    source: 'Federal long-term capital-gains brackets (0/15/20%).',
    defaultNote: 'Default 15%.',
  },
  'taxes.gainFraction': {
    label: 'Taxable gain fraction',
    explanation: 'Share of each taxable-account withdrawal that is capital gain (the rest is your cost basis, untaxed).',
    source: 'Simplification.',
    defaultNote: 'Default 0.5.',
  },
  'taxes.ssTaxable': {
    label: 'Taxable share of Social Security',
    explanation: 'Up to 85% of Social Security benefits are federally taxable depending on income. The app taxes this share at your ordinary effective rate.',
    source: 'IRS Publication 915.',
    defaultNote: 'Default 85%.',
    verifyUrl: 'https://www.irs.gov/publications/p915',
  },
  'taxes.penalty': {
    label: 'Early-withdrawal penalty',
    explanation: 'If on, pre-tax and HSA withdrawals before age 59½ pay an extra 10%. Rule-of-55 and 457(b) exceptions are not modelled; a warning appears either way.',
    source: 'IRC §72(t).',
    defaultNote: 'Default on.',
  },

  // ------------------------------------------------------------ limits, RMD, SS, Medicare
  'irsLimits': {
    label: 'IRS contribution limits',
    explanation:
      'Annual limits for 401(k)/403(b) deferrals (402(g)), catch-ups (50+, and the 60–63 "super" catch-up that replaces it), total additions (415(c)), the compensation cap (401(a)(17)), IRA and HSA. 401(k) and 403(b) share one limit per person; 457(b) has its own. Years after the table grow with inflation, rounded down to $500. From 2026, catch-ups of people whose prior-year wages exceed the threshold must be Roth.',
    source: 'Seed values for 2025/2026 from IRS announcements (Notice 2024-80, Notice 2025-67) — verify at irs.gov.',
    defaultNote: 'SEED — rows are marked unverified until you tick "verified".',
    verifyUrl: IRS,
  },
  'catchUp': {
    label: 'Catch-up contributions',
    explanation: 'From the year you turn 50 you may defer an extra amount; in the years you turn 60–63 a larger "super catch-up" replaces it. When enabled, the app contributes up to the catch-up limit if your contribution setting asks for more than the base limit.',
    source: 'IRC §414(v), SECURE 2.0 §109.',
    defaultNote: 'See the IRS limits table.',
    verifyUrl: IRS,
  },
  'matchTiers': {
    label: 'Employer match',
    explanation: 'Each tier matches a % of your deferral within a band of your pay. "100% of the first 4%, then 50% of the next 2%" gives 5% of pay if you defer 6% or more. The match is computed on pay capped at the 401(a)(17) limit.',
    source: 'Your plan\'s Summary Plan Description.',
    defaultNote: 'No default — check your plan.',
  },
  'rmdAges': {
    label: 'RMD start age',
    explanation: 'Required minimum distributions from pre-tax accounts start at 73 if born 1951–1959 and at 75 if born 1960 or later. The amount is the prior year-end balance divided by the IRS Uniform Lifetime Table factor. Roth IRAs and (from 2024) Roth 401(k)s have none. While still working, employer-plan RMDs are deferred.',
    source: 'SECURE 2.0 Act §107; IRS Publication 590-B (Uniform Lifetime Table) — verify at irs.gov.',
    defaultNote: 'SEED table.',
    verifyUrl: 'https://www.irs.gov/publications/p590b',
  },
  'ssFactors': {
    label: 'Social Security claiming factors',
    explanation:
      'Your full-retirement-age amount (PIA) drives the curve: claiming early reduces it 5/9% per month for the first 36 months and 5/12% per month beyond; delaying past FRA adds 2/3% per month (8%/yr) up to 70. The statement\'s 62 and 70 amounts are only a cross-check. Benefits are in today\'s dollars and rise with inflation (COLA). Full retirement age is 67 if born 1960 or later.',
    source: 'Social Security Administration claiming rules.',
    defaultNote: 'Amounts come from your SSA statement (ssa.gov/myaccount).',
    verifyUrl: SSA,
  },
  'ssSpousal': {
    label: 'Spousal benefit',
    explanation: 'A spouse may receive up to 50% of the other\'s PIA minus their own PIA, starting when both have claimed; reduced if taken before own FRA (25/36% per month for 36 months, then 5/12%), with no delayed credits.',
    source: 'SSA spousal benefit rules.',
    defaultNote: 'On by default.',
    verifyUrl: 'https://www.ssa.gov/benefits/retirement/planner/applying7.html',
  },
  'pension': {
    label: 'Pension',
    explanation: 'Either your plan\'s estimate (monthly, in dollars at the start age) or the formula final average compensation × years × multiplier. The survivor option reduces the benefit by its %. COLA compounds from the start. Only the taxable % is taxed at your ordinary rate. Pensions are nominal — without a COLA they lose purchasing power.',
    source: 'Your plan\'s benefit statement.',
    defaultNote: 'No default amount.',
  },
  'otherIncome': {
    label: 'Other income',
    explanation: 'Part-time work, rental income, annuities… entered monthly in today\'s dollars between a start and end age of its owner. If not inflation-adjusted, the amount is fixed in nominal dollars from the plan start.',
    source: 'You.',
    defaultNote: '',
  },
  'medicareAge': {
    label: 'Medicare age',
    explanation: 'Before this age a retired person pays the pre-Medicare premium and out-of-pocket costs; from it, Part B + Part D + supplement + out-of-pocket. Someone still working past 65 is assumed to keep employer coverage.',
    source: 'Medicare eligibility at 65.',
    defaultNote: 'Default 65.',
    verifyUrl: MEDICARE,
  },
  'pre65': {
    label: 'Pre-Medicare coverage',
    explanation: 'ACA marketplace or COBRA premium per person per month, plus annual out-of-pocket costs, while retired and younger than the Medicare age. Varies hugely by state, age and subsidy — use a quote from healthcare.gov.',
    source: 'Your quote.',
    defaultNote: 'No default.',
    verifyUrl: 'https://www.healthcare.gov/',
  },
  'partB': {
    label: 'Medicare Part B premium',
    explanation: 'Standard monthly Part B premium per person. Higher-income surcharges (IRMAA) are not modelled.',
    source: 'Seed $202.90/month for 2026 (CMS announcement) — verify at medicare.gov.',
    defaultNote: 'SEED $202.90.',
    verifyUrl: MEDICARE,
  },
  'partD': {
    label: 'Part D / supplement / Advantage',
    explanation: 'Drug-plan premium and either a Medigap supplement or a Medicare Advantage premium, per person per month. Typical ranges: Part D $0–$100, Medigap $100–$300, Advantage often $0–$50 with higher out-of-pocket.',
    source: 'Plan quotes from medicare.gov plan finder.',
    defaultNote: 'No default — enter quotes.',
    verifyUrl: 'https://www.medicare.gov/plan-compare/',
  },
  'salaryGrowth': {
    label: 'Salary growth',
    explanation: 'Nominal annual raise. Percentage-of-salary contributions and matches grow with it.',
    source: 'Your expectation; long-run US wage growth ≈ inflation + 1%.',
    defaultNote: 'Default 3%.',
  },
  'retirementAge': {
    label: 'Retirement age',
    explanation: 'Contributions stop and employer plans become accessible at this age. Fractions are allowed (62.5 = 62 and 6 months). Household spending starts when the later spouse retires.',
    source: 'You.',
    defaultNote: 'Default 65.',
  },

  // ------------------------------------------------------------ accounts
  'taxTreatment': {
    label: 'Tax treatment',
    explanation: 'Pre-tax: withdrawals taxed as ordinary income. Roth: tax-free. Taxable: only the gain part is taxed at the capital-gains rate. HSA: tax-free for healthcare (used first for healthcare), otherwise taxed like pre-tax.',
    source: 'PLAN §5.6.',
    defaultNote: 'Choosing an account type pre-fills the usual treatment.',
  },
  'esop.model': {
    label: 'ESOP company stock model',
    explanation: '"Small-cap shifted": each year\'s company return = small-cap return − small-cap average + your growth assumption, so it keeps small-cap volatility and correlation but averages your number. A single company is riskier than the whole small-cap market — treat results as optimistic. "Fixed rate" grows at your assumption every year.',
    source: 'PLAN §5.3.',
    defaultNote: 'Default small-cap shifted, 6% growth.',
  },
  'esop.vesting': {
    label: 'ESOP vesting',
    explanation: 'Vested % = the highest schedule step reached by years of service. The unvested part is forfeited when you separate (retire) before 100%. If your statement shows a vested dollar amount, enter it as an override floor.',
    source: 'Your plan\'s Summary Plan Description. Template: 7-year graded (3 yrs 20%, +20%/yr, 7 yrs 100%).',
    defaultNote: 'Check graded vs cliff in your SPD.',
  },
  'esop.diversification': {
    label: 'ESOP diversification',
    explanation: 'Statutory: from age 55 with 10 years of service you may diversify 25% of company stock, and at 60 up to 50% cumulative. "At retirement" moves everything to a balanced mix when you separate.',
    source: 'IRC §401(a)(28)(B).',
    defaultNote: 'Default statutory.',
  },
  'esop.distribution': {
    label: 'ESOP distribution',
    explanation: 'Roll to IRA: at separation the vested balance moves to a pre-tax IRA invested 60/40. Installments: paid out in 5 equal fractions over 5 years, taxed, the net deposited in the taxable account.',
    source: 'Typical ESOP distribution options (check your SPD).',
    defaultNote: 'Default roll to IRA.',
  },
  'stateRefund': {
    label: 'State plan: pension, refund or DC',
    explanation: 'Pension: the balance is your member contributions to a defined-benefit plan. They fund the linked pension, so they are not projected or counted as savings (counting both would double count). Refund of contributions: you give up the pension — the linked pension is never paid; the account earns nothing in the model, cannot be withdrawn, and at the refund age the amount moves either to a traditional IRA (untaxed rollover) or to the taxable account after tax. Defined contribution: the balance is invested and projected like any other account; a linked pension is unaffected.',
    source: 'PLAN §11 Q5; linked-pension rule added for defined-benefit plans such as MPSERS.',
    defaultNote: 'Template default: pension option, linked to the spouse\'s pension stream.',
  },
  'mpsersMip': {
    label: 'MPSERS Member Investment Plan (MIP), Graded tier',
    explanation: 'Michigan Public School Employees Retirement System (MPSERS) — Member Investment Plan, Graded contribution tier (confirmed by you). Confirmed: (1) pension = 1.5% × final average compensation × years of service, where final average compensation is the average of her best 3 years of pay; (2) MIP Graded tier = members first hired 1990-01-01 to 2008-06-30, member contributions graded by wage band and made pre-tax; (3) taking a refund of contributions forfeits the pension. Still to VERIFY with ORS (michigan.gov/orsschools) or her annual statement: (a) the post-retirement increase — ORS describes a fixed 3% increase each October after a full year of retirement, believed non-compounding (3% of the original benefit), modelled as a simple 3% COLA starting after one year; (b) retirement eligibility — commonly age 60 with 10 years of service, or any age with 30 years; (c) survivor (joint-and-survivor) options reduce the benefit — enter the reduction from her pension estimate. Michigan exempts some public pension income from state income tax depending on birth year; that is NOT modelled (only the effective state rate you enter applies).',
    source: 'Plan tier and 3-year final average compensation confirmed by the user; COLA timing, eligibility ages and survivor reductions are unverified summaries of ORS / MPSERS MIP descriptions — verify with ORS (michigan.gov/orsschools) or her annual statement.',
    defaultNote: 'Template: 1.5% multiplier on best-3-year final average compensation, start age 60 (verify), 3% simple increase after 1 year (verify), 100% taxable; final average compensation and years left blank for you to enter.',
    // No verifyUrl: tests/qa privacy allowlist does not include michigan.gov (address kept in the text above).
  },
  'pensionCola': {
    label: 'Pension COLA type and timing',
    explanation: 'Compound: each increase is a % of the current benefit (benefit × (1 + c)^n). Simple: each increase is a % of the ORIGINAL benefit (benefit × (1 + c·n)), so raises do not compound. "Starts after N years" delays the first raise: with 0 the first raise is in the second calendar year of payments; with 1 it is in the third (after a full year of retirement). Pension amounts are in nominal dollars and do not follow inflation except through this COLA.',
    source: 'Plan-specific; see your plan\'s benefit description.',
    defaultNote: 'Default: compound, starting the year after payments begin.',
  },
  'allocation': {
    label: 'Allocation breakdown',
    explanation: 'Household balances split by asset class (target-date funds expanded with the glide path for this year) and by tax treatment. Accounts without holdings are shown as "not specified" (the engine models them as 60/40).',
    source: 'Your holdings.',
    defaultNote: '',
  },
  'allocationOverride': {
    label: 'Stock allocation override',
    explanation: 'Re-splits every non-target-date, non-company-stock holding to this stock/bond mix, keeping relative weights within each side. Target-date funds and ESOP company stock keep their share.',
    source: 'src/model/overrides.ts.',
    defaultNote: 'Off = your actual holdings.',
  },

  // ------------------------------------------------------------ modelling conventions (simulate.ts header)
  'conventions.timing': {
    label: 'Timing conventions',
    explanation: 'Year 1 runs from the plan-start month to December 31 (pro-rated); later steps are calendar years. Spending, healthcare and income happen at the start of each year; contributions mid-year; balances are reported at year end. Ages follow birth month; IRS age rules (catch-up, RMD) use age reached by December 31.',
    source: 'src/engine/simulate.ts header.',
    defaultNote: '',
  },
  'conventions.accessibility': {
    label: 'When accounts can be used',
    explanation: 'Employer plans (401k, 403b/457, state DC, ESOP) can only be withdrawn from after their owner retires (no in-service withdrawals). IRAs, HSA, taxable and cash can be used any time. RMDs apply only once an account is accessible.',
    source: 'src/engine/simulate.ts header.',
    defaultNote: '',
  },
  'conventions.contributions': {
    label: 'Contribution conventions',
    explanation: 'Limits apply to annual amounts and are pro-rated by time worked. The match uses your actual (post-limit) deferral %. Roth deferrals and mandatory-Roth catch-ups go to a Roth part of the same plan. What-If extra savings are added to the account\'s own contribution (subject to limits), or deposited monthly until the owner retires.',
    source: 'src/engine/simulate.ts header.',
    defaultNote: '',
  },
  'conventions.survivor': {
    label: 'Not modelled (v1)',
    explanation: 'Death of a spouse, tax brackets, IRMAA, Rule of 55, the 20% pre-65 HSA penalty, and in-service withdrawals are not modelled. Both spouses are assumed alive to the horizon.',
    source: 'PLAN §11.',
    defaultNote: '',
  },

  // ------------------------------------------------------------ app
  'passcode': {
    label: 'Passcode (privacy screen)',
    explanation: 'Hides your numbers from someone glancing at your unlocked phone. It is NOT encryption: data in the browser\'s storage is plain text and readable with developer tools or a device backup. Only a salted PBKDF2 hash of the passcode is stored, never exported. Locks on launch and after 5 minutes in the background.',
    source: 'src/storage/lock.ts.',
    defaultNote: 'Off by default. Forgetting it does not lose data (you can erase or re-import).',
  },
  'backup': {
    label: 'Backups',
    explanation: 'All data lives only on this device. Export saves a JSON file via the share sheet (Files, AirDrop) — it contains all your numbers, so keep it private. Import replaces everything on this device with the file\'s contents.',
    source: 'PLAN §8.',
    defaultNote: 'Reminder after 30 days without an export.',
  },
  'history.projection': {
    label: 'Actual vs projected',
    explanation: 'The projected line is a Fixed-returns projection in nominal dollars. With at least two months of snapshots it starts from your earliest snapshot month (using those balances, current contributions and the selected preset); otherwise it starts from your current balances.',
    source: 'Deterministic engine run on this device.',
    defaultNote: '',
  },
};

export function getAssumption(id: string): AssumptionInfo | undefined {
  return ASSUMPTIONS[id];
}
