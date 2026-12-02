# Market data sources

`data/market/returns.json` is generated from the files in this folder by
`scripts/build-market-data.mjs` (`npm run market-data`). All values are annual,
nominal, in USD, calendar year (Jan–Dec), stored as decimals. Coverage: 1928–2025.

All sources retrieved **2026-12-02**. Retrieval dates and license notes are also in
`manifest.json`, which the build script copies into `returns.json.sources`.

## 1. Damodaran — Historical Returns on Stocks, Bonds and Bills

- Page: https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/histret.html
- File: https://pages.stern.nyu.edu/~adamodar/pc/datasets/histretSP.xls
  (sha256 `28b8110916a15a4dcc11c87c6422510704608ddedcdfa67a1298abdc22e49c69`;
  workbook "Date updated" cell = 2026-01-01, data through 2025).
  Note: `www.stern.nyu.edu/~adamodar/...` redirects to plain-HTTP `people.stern.nyu.edu`;
  use the `pages.stern.nyu.edu` URL above.
- Terms: freely published by Prof. Aswath Damodaran (NYU Stern) for research and
  education. Cite: Damodaran, A., "Historical Returns on Stocks, Bonds and Bills: 1928–2025".
- Committed as CSV (the binary .xls is not committed):
  - `histretSP_Returns_by_year.csv` — sheet "Returns by year", verbatim.
  - `histretSP_Inflation_Rate.csv` — sheet "Inflation Rate" (FRED CPIAUCNS), verbatim; used to cross-check CPI.
- Columns used (located by header label in the row whose first cell is `Year`):
  | series | column header |
  |---|---|
  | sp500 | `S&P 500 (includes dividends)` |
  | tbill | `3-month T.Bill` (average 3-month T-bill rate over the year) |
  | tbond10 | `US T. Bond (10-year)` (constant-maturity 10-yr bond, repriced from FRED yields) |
  | baa | `Baa Corporate Bond` (same method on Moody's Baa yields) |
  | cpi | `Inflation Rate` |
- **CPI convention:** the `Inflation Rate` column is the **December-to-December** change in
  CPI-U (not the annual-average change): 2008 = 0.09%, 2021 = 7.04%, 2022 = 6.45%, 1931 = −9.32%
  (annual-average changes would be ≈ 3.8%, 4.7%, 8.0%, −9.0%). Dec/Dec is the right convention for
  calendar-year (Jan–Dec) returns.
- Damodaran's own "US Small cap (bottom decile)" column is **not** used (we use French Lo 20).

### Conversion (.xls → CSV)
One-off, with Python 3 and xlrd 2.0.1 (not an app dependency), using `xls2csv.py` in this folder:
```sh
pip install --target /tmp/pylib xlrd==2.0.1
curl -sS -o /tmp/histretSP.xls https://pages.stern.nyu.edu/~adamodar/pc/datasets/histretSP.xls
python3 -I data/market/raw/xls2csv.py /tmp/pylib /tmp/histretSP.xls data/market/raw
```
It writes every cell of the two sheets; floats are written with `repr()` (full
precision), the "Date updated" cell as an ISO date, trailing empty cells trimmed.

## 2. Kenneth R. French Data Library

Library: https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/data_library.html.
Terms: freely published by Prof. Kenneth R. French for research and education. Cite:
Kenneth R. French Data Library (Fama/French). Files are committed verbatim (unzipped).

### smallCap — Portfolios Formed on Size
- https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/Portfolios_Formed_on_ME_CSV.zip
  (sha256 `05a799e6fcea1c6f185d4ce4b5faf8f8c73e031b74f563774bec7abd74843cfc`; built from the 202609 CRSP database)
- `Portfolios_Formed_on_ME.csv`, section `Value Weight Returns -- Annual from January to December`,
  column `Lo 20` (bottom size quintile, value-weighted). Percent → decimal. 1927–2025; we use 1928+.
- Note: 1933 = +171.6% is genuine (Damodaran's bottom decile shows +146.6%); the build's
  plausibility bound for smallCap is therefore (−100%, +200%) instead of ±150%.

### intl — International Research Returns: International Indices
- https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/F-F_International_Indices.zip
  (sha256 `6292f7eadfbd7f7dbe9a3fd08d4181f59509973ee4a222040c34b0e4223a687b`)
- `Ind_all.Dat` (whitespace-delimited text): annual block
  `Value-Weight Dollar Returns  All 4 Data Items Not Reqd`, column `Mkt`.
  This is a developed ex-US market index built from ~13 EAFE countries (value-weighted
  within country, countries weighted by EAFE weight), USD, dividends included.
  **First year 1975**, through 2025. It is the longest free developed ex-US series in the library.
- MSCI EAFE itself is intentionally **not** used: it is licensed. (French's raw country
  data come from MSCI for 1975–2006 and Bloomberg from 2007; he publishes the derived returns freely.)
- **Proxy:** 1928–1974 have no intl data; those years use the sp500 value and are listed in
  `returns.json.proxied.intl` (47 years). `bootstrapEra: 'fullDataOnly'` uses 1975+ only.

### Cross-check only — Developed ex US 3 Factors
- https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/Developed_ex_US_3_Factors_CSV.zip
  (sha256 `1a332cb17a5b4f93e0e887bc8d7c0ee65e9dce4bf7914d8748b17635744c62d4`)
- `Developed_ex_US_3_Factors.csv`, section `Annual Factors`: `Mkt-RF + RF` (1991–2025).
  The build fails if the mean absolute difference vs `intl` exceeds 3pp (currently 1.17pp).
  Rejected as the intl series because it starts in 1991 (vs 1975).

## Build & validation
`npm run market-data` (or `-- --check` to validate without writing) parses the files above,
locating sections/columns by label (not line numbers), and fails (exit 1) unless:
contiguous 1928..lastYear (lastYear = last year present in all Damodaran series); no
NaN; |stock| < 150% (smallCap −100%..+200%); CPI in [−15%, 20%]; T-bill in [−1%, 20%];
CPI matches the FRED sheet; and spot checks within ±0.5pp: S&P 500 1931 −43.8%,
2008 −36.55%, 2022 −18.0%; 10-yr T-bond 2008 +20.1%, 2022 −17.8%; CPI 2022 6.5%.
Gaps in smallCap/intl (start or end) are filled with sp500 and listed in `proxied`.
It prints per-series arithmetic/geometric mean and stdev (full period and 1970+).

## Annual refresh (e.g. early 2027 for 2026 data)
1. Download the new `histretSP.xls` (Damodaran usually updates in January) and run the
   conversion above; download and unzip the three French zips into this folder,
   overwriting `Portfolios_Formed_on_ME.csv`, `Ind_all.Dat`, `Developed_ex_US_3_Factors.csv`.
2. Update `retrievedOn` in `manifest.json` (and the sha256/dates in this file).
3. `npm run market-data` — read the printed stats and spot checks.
4. `npx vitest run tests/data`.
If French has not yet published the new year when Damodaran has, the missing small/intl
year is proxied by sp500 and listed in `proxied` (re-run once French updates).
