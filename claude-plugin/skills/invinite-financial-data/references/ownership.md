# Ownership: holders, fund holdings, insiders

Read this when the question is who owns a stock or a fund, how institutions moved, what a fund holds, or what
insiders bought, sold or hold.

## Who holds an instrument: `get_holders`

- `symbol` is ONE stock, ETF, closed-end fund or ETN (or a company CIK, or a fund key such as `S000024908`).
- Three sources, each with its own date, never merged:
  - `source=13f`: 13F managers. Positions are as of the quarter end (`period_end` picks the quarter) and are filed up
    to 45 days later. Keep the quarter end and the filing date apart.
  - `source=nport`: funds' N-PORT reports (listed funds holding it, as a % of their net assets); each fund's latest
    report, about 60 days after its quarter end.
  - `source=issuer_file`: ETFs whose own daily or monthly holdings file holds it.
- Without `source`: an overview, each source's top rows with its state, as-of date and total (`meta.sections`), no
  paging. The sources overlap (a manager's 13F contains its funds' N-PORT positions; an ETF's issuer file repeats its
  N-PORT report): never add them up. Pick one `source` for a full, paged list.
- Keep value and share count apart; `instruments=all` (13F) adds options and principal amounts to shares.
- `changes=true` (Pro): quarter-over-quarter 13F changes in the symbol, `type` any of `new`, `added`, `reduced`,
  `sold_out`, `unchanged` (without `type`: every change but `unchanged`); `prior_period_end` picks the quarter to
  compare with.
- One manager's 13F portfolio: `filer=<CIK>` without `symbol` (`changes=true` for its changes). Find the CIK with
  `search_instruments scope=filers phase=manager q=<name>`.
- One 13F-HR or NPORT-P filing's lines as filed: `accession=<…>`.
- 13F history (holdings over time, holders over time, a position's change history): `period_end_gte` /
  `period_end_lte` (calendar quarter ends, at most 40 quarters) instead of `period_end`; 13F managers only (without
  `source` the tool reads `source=13f`; with `changes=true` at most one `filer`). Rows come newest quarter first, each
  with its own `as_of` (changes: `as_of` and `prior_as_of`). `meta.periods` lists every quarter (changes: every compared
  pair) with its availability: `complete`, `complete_empty`, `partial`, `pending`, `excluded` or `quarter_unavailable`.
  A quarter the store does not hold is listed as `quarter_unavailable`, never dropped: say so instead of reading the
  gap as no position, and never read a change across it. Follow `next_cursor` while `has_more` is true, even on a
  short page. Example: `get_holders symbol=AAPL filer=0000102909 changes=true period_end_gte=2025-03-31` is that
  manager's AAPL change history. Every page is billed as one call. 13F history is still being loaded (to 8 quarters):
  a quarter not loaded yet reads `quarter_unavailable`, so keep the range to the quarters you need.
- Lite, 1 credit per call (changes: Pro).


- Partial 13F coverage can describe the whole reporting quarter; some reported holders may be missing, even on
  an empty page. `has_more=false` only ends pagination. `latest_processed_filing_date` is a maximum successful
  filing date, not a complete-through boundary, reporting-period end or response pin. In an overview it belongs
  only to its 13F source section. Omit unknown dates; do not promise future arrivals.
- Changes omits comparisons without reliable current/prior snapshots or required amounts. Absence from an
  incomplete snapshot does not prove a new purchase or a sale.

## What a fund holds: `get_fund`

- `fund`: an ETF or closed-end fund ticker, or its fund key. `include` any of `profile` (default), `holdings`,
  `weights`, `dividends`, `splits`, `coverage`; each part is billed separately.
- Holdings come from the freshest composition: the issuer's daily or monthly holdings file, else the fund's latest
  N-PORT report. The answer names its source and `as_of`: state both with the numbers. `as_of=YYYY-MM-DD` reads the
  composition stored on or before that day.
- `weights` gives sector, country and asset-class weights of the same composition (`dimension=sector` for one).
- A stated reason replaces rows: a single-asset trust has no holdings list; an issuer file more than 5 trading days
  old is stale; no composition yet means coverage is pending. Repeat the reason, do not call the fund empty.
- An ETF of `structure` `exchange_traded_trust` (GLD, IBIT, USO) files no holdings report: holdings and weights are
  refused by name.
- Who holds the fund itself: `get_holders symbol=SPY`.

## Insider trades: `get_insider_trades`

- `company` (comma list allowed), or `owner` = an insider's own CIK (the `owner_cik` of a trade row) for that
  person's trades across every issuer. One of the two is required. Standard, 1 credit.
- `side=buy|sell`, `from` / `to` (filing date), `traded_from` / `traded_to` (`transaction_date`), `is_derivative`
  (`false` = shares only: use it for a buy / sell total; `true` = options and RSUs).
- Rows carry the person, role, shares, price and filing time; where the SEC Form 3/4/5 dataset has reached them also
  the trade date, the derivative terms, direct / indirect ownership, footnotes and `is_10b5_1` (a sale under a Rule
  10b5-1 plan is pre-scheduled and routine). Those fields are null on rows the dataset has not reached: say "not
  stated", not "no".
- `id=<…>` returns one transaction.
- Funds have no insider trades.

## Insider holdings (historical holding-only lines)

`call_api path=/v1/insider-holdings query={company: "AAPL"}` (or `owner: "<cik>"`): the holdings stated on Forms 3,
4 and 5 without a transaction, direct or indirect, with derivative terms (options, RSUs); `as_of` is the reported
date. These are historical lines, not a current portfolio. Standard, 1 credit.

## Insider positions (latest reported state)

`call_api path=/v1/insider-positions query={company: "AAPL"}` reconstructs the latest publicly reported state from
holdings and trade closing balances. Use `owner: "<cik>"` for one person across issuers; supplying both filters
selects their intersection. This is reported evidence, not guaranteed present-day ownership or complete coverage.
Trades remain historical movements and Holdings remain historical holding-only lines. Never derive a current
portfolio from raw holdings pages or sum repeated post-transaction closing balances.

The default is open resolved positions. `include_unresolved: true` includes separate issue records, not confirmed
extra holdings; unresolved counts and exclusions remain visible by default. Check readiness, source coverage,
missing history and last reported dates: partial or pending coverage is not an empty portfolio, and unknown
quantities are not zero. Standard, 1 credit per operation; the list summary is included.

Use the list's full-filter summary rather than summing pages. It aggregates eligible positions by owner within
compatible issuer, underlying class and share basis. Present actual stock, non-target potential stock and
performance targets separately; a supported target contributes once and is not guaranteed to vest. Do not combine
issuers or incompatible classes/bases. Explain exclusions, including unknown equivalents and unallocatable
beneficial-ownership overlaps; the total is reported interests, not necessarily unique shares. The exact Other
owners bucket covers the remaining eligible owners, not unloaded pages. Narrow an over-broad query when requested.

Keep the returned `snapshot` and filters for list continuation, and pass the same snapshot to
`/v1/insider-positions/{id}` and `/v1/insider-positions/{id}/observations` (including observation pagination).
If a pin expires and returns `restart_required`, restart the list; do not append fresh rows to old results.

## Holders above 5 % (Schedule 13D / 13G)

`call_api path=/v1/beneficial-ownership query={company: "AAPL"}` (or `filer: "<cik>"` for one reporting person
across companies): one row per filing with every reporting person of its cover pages (shares with sole and shared
voting and dispositive power, aggregate amount, percent of class). 13D = activist, 13G = passive (`type`). By default
only the latest filing per company, primary reporting person and class (`current: true`); `current: false` returns
the amendment chain, newest first, linked by `supersedes_accession`. A 13G is not a portfolio position: a
manager's positions are the 13F holders. Structured filings since 2024-12-18, listed companies only. Standard, 1
credit.

## Planned insider sales (Form 144)

`call_api path=/v1/insider-sale-notices query={company: "AAPL"}` (or `owner: "<cik>"`): notices of a proposed sale
of restricted or control securities, with the securities to be sold, how they were acquired and the seller's sales
of the past three months. A notice is a proposed sale, not an executed one; a 144/A names the notice it replaces in
`replaces_accession` and the replaced notice names it in `replaced_by`. Electronic notices since 2023-04-13, listed
issuers only. Standard, 1 credit.

## Presenting ownership

Name every holder with its source and date, separate institutions, funds and insiders, and call out the reporting
lag of 13F and N-PORT data. Summarise insider activity as buys versus sells by person and role, not as one net number
across derivative and non-derivative rows.
