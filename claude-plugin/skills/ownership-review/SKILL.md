---
name: ownership-review
description: Use when the user asks who owns a company or a fund, which institutions bought or sold it last quarter, which funds hold it, who holds more than 5 % or is an activist, what insiders bought, sold, hold or plan to sell, or what one insider or one investment manager has been doing.
---

# Ownership review

1. **Resolve the symbol** with `search_instruments` (`symbol=` for a ticker, `q=` for a name). A fund has holders but
   no insider trades; for what a fund itself holds, use `get_fund include=["holdings"]`.
2. **Institutions**: `get_holders symbol=AAPL source=13f` for the largest 13F managers (`period_end=` picks a
   quarter), then `get_holders symbol=AAPL changes=true` for the biggest adds and cuts quarter over quarter
   (`type=new,sold_out` for new and exited positions).
3. **Funds holding it**: `get_holders symbol=AAPL source=nport`.
4. **Insiders** (stocks only): `get_insider_trades company=AAPL from=<six months ago>` for historical trades
   (`side=buy` / `sell`; `is_derivative=false` for share trades only). For latest reported positions, use
   `call_api operation_id=listInsiderPositions query={company: "AAPL"}`. For historical holding-only lines, use
   `call_api operation_id=listInsiderHoldings query={company: "AAPL"}`.
5. **One insider by name**: `get_insider insider="steven jobs"` (a name works in any case, with or without spaces,
   `-` or `_`; a CIK works too) answers the person, every issuer relationship (director, officer, 10 % owner, titles,
   active) and `return_stats`. A 409 `ambiguous_name` lists the candidates: pass one id. `include=["portfolio"]` is
   the valued portfolio (reported share counts at the last close, exact), `include=["changes"]` what each trade date
   did to it, `include=["performance"]` the time-weighted index (grants and tax withholding never count as return);
   each part is billed separately. Coverage is the issuers in the insider data: say so on an empty answer.
   **One insider across issuers**: take the `owner_cik` of a trade row, then `get_insider_trades owner=<cik>` and
   `call_api operation_id=listInsiderPositions query={owner: "<cik>"}` for latest reported positions; use
   `operation_id=listInsiderHoldings` for historical holding-only lines. Both company and owner filters together intersect.
6. **One manager's portfolio**: find the CIK with `search_instruments scope=filers phase=manager q=<name>`, then
   `get_holders filer=<cik>` (and `changes=true`).
   **History**: `period_end_gte` / `period_end_lte` (quarter ends) return every quarter of the range: `get_holders
   filer=<cik> period_end_gte=2025-03-31` for the portfolio over time, `get_holders symbol=AAPL period_end_gte=2025-03-31`
   for the 13F holders over time, `get_holders symbol=AAPL filer=<cik> changes=true period_end_gte=2025-03-31` for one
   position's change history. Read `meta.periods`: a `quarter_unavailable` quarter is a gap in the store, not a sale.
   Each page is billed as one call. 13F history is still being loaded (to 8 quarters): a quarter not loaded yet reads
   `quarter_unavailable`, so keep the range to the quarters you need.
7. **Holders above 5 % and activists**: `get_holders symbol=AAPL source=13dg` for the current holders of 5 % or more
   by percent of class (one row per Schedule 13D / 13G filing, a group is one row), then `call_api
   operation_id=listBeneficialOwnershipFilings query={company: "AAPL"}` for those filings in full, with shares and percent of class
   per reporting person; `type: "activist"` for 13D only, `current: false` for the whole amendment chain (each filing
   names its predecessor in `supersedes_accession`, how it is known in `supersedes_note`, and its successor in
   `superseded_by`), `filer: "<cik>"` for one holder across companies. Without `company` and `filer`: the whole
   market's filings of the last 7 days. If `meta.coverage.state` is `partial`, say that older filings are still being
   loaded (from `meta.coverage_start` on they are complete); never read an empty page as "no activist".
8. **Planned insider sales**: `call_api operation_id=listInsiderSaleNotices query={company: "AAPL"}` for Form 144 notices
   (shares to sell, broker, approximate sale date, the seller's sales of the past three months; `owner: "<cik>"` for
   one seller). A notice is a proposed sale; `executed_trades` lists the seller's Form 4 sales of the issuer within 90
   days that match it (a match, not a filed link), and `get_insider_trades` reads every executed trade.

9. **Members of Congress**: `get_politician_trades` is the STOCK Act feed (newest filing first; `politician=` an id
   or a name such as Nancy Pelosi, `company=`, `side=`, `min_amount=`), `get_politician` the member with
   `return_stats` and, with `include=["portfolio","performance"]`, the estimated portfolio and its daily index.
   Amounts are filed ranges, never exact; filings arrive up to 45 days after the trade; the portfolio and the
   performance are estimates (`estimated: true`) from those ranges, not balances; `returns_after` and `return_stats`
   are exact price returns (after a sale a falling price is good timing). Ranking members by excess return is
   `call_api operation_id=listPoliticians query={sort: "-excess_m3_filed"}`; `min_trades` keeps one lucky trade off the list.

## Present it

- Tables of the largest holders with value and share count, each with its source and date.
- Notable new and exited positions, and the largest adds and cuts.
- Politician trades: member, side, filed range (state it as a range) and both dates; call a portfolio or performance
  an estimate every time.
- Insider buys versus sells by person and role; a sale flagged `is_10b5_1` was pre-scheduled under a trading plan
  and is routine. Fields the SEC dataset has not reached are "not stated", not "no".
- Then three sentences on whether ownership is shifting.

## Rules

- Partial 13F coverage can describe the whole reporting quarter; some reported holders may be missing, even on
  an empty page. `has_more=false` only ends pagination. `latest_processed_filing_date` is a maximum successful
  filing date, not a complete-through boundary, reporting-period end or response pin. In an overview it belongs
  only to its 13F source section. Omit unknown dates; do not promise future arrivals.
- Changes omits comparisons without reliable current/prior snapshots or required amounts. Absence from an
  incomplete snapshot does not prove a new purchase or a sale.

- Keep the sources apart and never add them up: a manager's 13F contains its funds' N-PORT positions.
- 13F positions are as of the quarter end and filed up to 45 days later; N-PORT reports about 60 days after their
  quarter end. State both dates (position date and filing date) and the lag.
- Keep value apart from share count. Trades are historical movements (including separately reported closing
  balances); Holdings are historical holding-only lines. Positions reconstruct the latest publicly reported state
  from both, not guaranteed present-day ownership. Never derive a current portfolio from raw holdings pages or sum
  repeated post-transaction closing balances.
- Positions default to open resolved records; `include_unresolved: true` opts into issue records, not additional
  confirmed holdings. Report unresolved counts and coverage even when records are omitted; partial or pending
  coverage, missing history and older report dates limit the answer. Unknown is not zero.
- Use the list response's full-filter summary, grouped by compatible issuer, share class and basis, and aggregate
  eligible positions by owner. Report stock, non-target potential stock and performance targets separately; a
  target counts once and does not guarantee vesting. Do not combine incompatible classes or issuers, or claim
  overlapping beneficial interests represent unique shares. Explain exclusions and overlap counts.
- Keep the list `snapshot` and filters for continuation and pass that snapshot to position detail and observations.
  If the pin expires (`restart_required`), restart the list rather than append fresh rows to the old result.
- A 13G is one holder's cover filing above 5 % of one class, not a portfolio position, and is filed late (up to 45
  days after the quarter for most passive holders): for a manager's positions use the 13F holders. Never add a 13D /
  13G holder's shares to its 13F position. Structured 13D / 13G filings start on 2024-12-18, Form 144 notices on
  2023-04-13, and both cover listed companies only.
- A Form 144 notice is not a sale: say "plans to sell" and check `replaced_by` (an amended notice replaces it).

Without a connected Invinite Data MCP server, load the `invinite-data-cli` skill: it maps every tool named here to an `invd` command.
