# Retirement Planner

A personal, offline retirement-planning app for iPhone (and any modern browser). It projects a
two-person household's retirement picture: accounts, employer match, ESOP vesting, a state pension,
Social Security, Medicare and healthcare costs, using fixed returns, historical backtests and
Monte Carlo simulation.

- **Private by design.** No backend, logins, analytics or paid APIs. All of your data lives
  only on your device (IndexedDB). The app makes **no network requests** after it loads, and a
  Content-Security-Policy enforces that.
- **Works offline.** After the first visit everything is cached, including the market data, so
  it works in airplane mode.
- **Installs to your home screen** as an app (a "PWA").
- **This repository is public, so it never contains your numbers.** It ships only the historical
  market dataset, empty account templates and an obviously fake demo household.

> Educational planning estimates, not financial, tax or legal advice. Results depend on
> assumptions you can view and change. Verify IRS, SSA and Medicare figures with official sources.

## Screens

| Screen | What it shows |
|---|---|
| **Dashboard** | Net worth, probability of success, balance at retirement (10th–90th percentile), sustainable monthly income, the age money runs out in bad scenarios, and a balance-over-time chart with percentile shading |
| **Accounts** | Add, edit, archive or delete accounts; contributions and match tiers; holdings and expense ratios; ESOP vesting; an allocation breakdown |
| **Income** | Social Security for each of you (claim age 62–70), pension, other income, healthcare costs, and a retirement income stack against expenses |
| **What-If** | Sliders with live results, saved scenarios, side-by-side compare, and "what does +1% buy me?" |
| **History** | Monthly balance snapshots per account, and actual vs projected |
| **Settings** (gear icon) | Every assumption, the IRS limits table, tax rates, inflation, backup/restore, passcode, reset |

Tap any **ⓘ** next to a number or assumption to see what it means and where the default came from.
Switch between **Today's $** (inflation-adjusted) and **Future $** (nominal) at the top of the
Dashboard and What-If screens.

## Install on iPhone

1. Open **https://denbchess365.github.io/retirement-planner/** in **Safari**.
2. Tap the **Share** button, then **Add to Home Screen**, then **Add**.
3. Open the app from the home-screen icon once while online, so it can cache itself.
4. From then on it works in airplane mode.

**Important:** on iPhone, the home-screen app has its **own storage**, separate from Safari tabs.
Always enter your data in the installed app. Data you type in a Safari tab won't appear there.

When a new version is deployed, the app shows **"Update available — Reload"**. Tap it when you're
not in the middle of editing.

## Back up and restore

Your data exists only on your phone. If you delete the app or clear website data, it's gone, so
back up regularly. The app reminds you if your last export is more than 30 days old.

- **Back up:** Settings → Backup → **Export**. The iOS share sheet opens. Choose
  **Save to Files** → **iCloud Drive** (for example, a "Retirement backups" folder). The file is
  named like `2026-12-02.retirement-backup.json`.
- **Restore:** Settings → Backup → **Import**, pick the file, check the summary, confirm. This
  **replaces** all data on the device. Your device's passcode setting is kept.
- Each backup records a **schema version**. Newer versions of the app upgrade older backups
  automatically. An older app refuses a backup made by a newer one rather than losing data.
- **Never commit a backup file to this repo.** `.gitignore` blocks `*.retirement-backup*.json`,
  and the deploy workflow runs a privacy check that fails on anything that looks like personal data.

**Passcode:** Settings → Passcode adds a lock screen on launch and after 5 minutes in the
background. It is a **privacy screen, not encryption**: someone with your unlocked phone and
developer tools could still read the stored data. If you forget it, tap **Forgot passcode?** on the lock screen: that erases the data on the device, and you then import your latest backup.

## How the projection works (short version)

- **Accumulation, year by year:** salary growth, your contributions (with the IRS limits table,
  including the 50+ catch-up and the higher 60–63 catch-up), employer match, ESOP vesting, fund
  expense ratios, and annual rebalancing (target-date funds follow a generic glide path).
- **Retirement, year by year:** your spending goal (today's dollars, raised with inflation),
  healthcare (pre-65 coverage, then Medicare with its own inflation rate), pension,
  Social Security, required minimum distributions (age 73 or 75 by birth year), and simple
  effective federal and state tax rates. Withdrawals go taxable → pre-tax → Roth by default.
- **Three methods:**
  - **Fixed:** constant returns per asset class (conservative / moderate / optimistic presets, editable).
  - **Historical:** runs your plan through every starting year since 1928 and shows the best, median and worst.
  - **Monte Carlo:** 5,000 simulations that draw whole historical years, so stocks, bonds and
    inflation keep their real-world relationships.
- **Success** means every year's spending, healthcare and taxes are paid through age 95 of the
  younger spouse (changeable).
- Fund past performance is shown for comparison only; projections use the asset-class model minus
  each fund's expense ratio.

The full design is in [PLAN.md](PLAN.md). The modelling conventions are listed at the top of
[`src/engine/simulate.ts`](src/engine/simulate.ts). Independent QA results are in
[QA_REPORT.md](QA_REPORT.md).

## Market data

`data/market/returns.json` holds annual returns from 1928 to the latest full year:

| Series | Source |
|---|---|
| S&P 500 total return, 3-month T-bill, 10-yr Treasury, Baa corporate bonds, CPI (Dec/Dec) | Aswath Damodaran, NYU Stern, "Historical Returns on Stocks, Bonds and Bills" |
| US small cap (bottom size quintile, value-weighted) | Kenneth R. French Data Library, "Portfolios Formed on Size" |
| International developed (from 1975; earlier years use the S&P 500 and are flagged) | Kenneth R. French Data Library, International Indices |

Proxies: emerging markets use the international series, TIPS and cash use T-bills, and US bonds
are 50% Treasury / 50% Baa corporate. Exact files, retrieval dates and terms are in
[`data/market/raw/SOURCES.md`](data/market/raw/SOURCES.md).

### Refresh the data (once a year, around February)

1. Download the new source files into `data/market/raw/` as described in
   [`SOURCES.md`](data/market/raw/SOURCES.md) (Damodaran's spreadsheet is converted to CSV with the
   included `xls2csv.py`).
2. Update `retrievedOn` in `data/market/raw/manifest.json`.
3. Run `npm run market-data`. It rebuilds `returns.json`, validates it (no missing years,
   spot checks for 1931, 2008 and 2022) and prints summary statistics.
4. Run `npm test`, then commit and push. The deploy updates the app.

## Develop

Requires Node 22.

```bash
npm install
npm run dev          # local dev server
npm test             # all unit tests (engine, storage, QA, UI logic)
npm run typecheck
npm run build        # production build in dist/
npm run preview      # serve the production build (test offline here)
npm run privacy-check
```

Folders:

- `src/engine/`: the pure projection engine, with no UI. It runs in a Web Worker (`src/worker/`).
- `src/model/`: the stored-data schema, defaults, and the builder that turns stored data plus a
  scenario into engine input.
- `src/storage/`: IndexedDB, backup, passcode.
- `src/ui/`: screens and charts.
- `tests/`: unit tests. `tests/qa/` holds the independent QA suite.

## Deploy to GitHub Pages

One-time setup:

1. On GitHub, open the repo's **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.

After that, every push to `main` runs `.github/workflows/deploy.yml`: install, run tests, run the
privacy check, build, publish. Watch it under the repo's **Actions** tab. When it's green, the app
is live at `https://denbchess365.github.io/retirement-planner/`.

Work happens on a branch. To publish it, open a pull request into `main` on GitHub and merge it.

## Not in v1 (ideas for later)

Precise federal/Michigan tax brackets, a Roth conversion planner, CSV import of Schwab statements,
a "when can we retire?" solver, long-term-care costs, death-of-a-spouse (survivor) modelling,
IRMAA, and encryption at rest.

## License

Copyright (C) 2026 the retirement-planner author.

This program is free software: you can redistribute it and/or modify it under the terms of the
**GNU General Public License v3.0 or later** (see [`LICENSE`](LICENSE)). It comes with no warranty.

Bundled libraries keep their own permissive licenses, all compatible with the GPL: Preact and
@preact/signals (MIT), uPlot (MIT), idb (ISC) and Workbox (MIT). The historical market data comes
from Aswath Damodaran (NYU Stern) and the Kenneth R. French Data Library; it is not covered by this
license. See [`data/market/raw/SOURCES.md`](data/market/raw/SOURCES.md) for citations and terms.
