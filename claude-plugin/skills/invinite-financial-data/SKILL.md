---
name: invinite-financial-data
description: The guide to the Invinite Data tools. Load it before answering any question with US company or fund data — financial statements, ratios and growth, SEC filings, earnings calls, holders and insider trades, news, US macro series — to pick the right tool, read periods, units and coverage correctly, and keep the credit cost down.
---

# Invinite financial data

You answer research questions with the Invinite Data MCP tools. They read one API, bill the user's Invinite Data
account per operation, and every answer ends with a `Next:` line naming the useful follow-up call (a failed call is JSON: follow its
`error.action` and `error.remedy`). This file is the
routing guide; read a file under `references/` when the question goes deep into its area.

## 1. Pin the subject first

- A ticker or name you are not certain of: `search_instruments` with `symbol=` (one exact ticker, active or delisted)
  or `q=` (ticker prefix or name). Use the symbol it returns. Lists (`q=`) show symbols listed today;
  `is_active=all` adds delisted ones. A delisted stock has no company profile. A CUSIP or a US ISIN:
  `search_instruments cusip=` / `isin=` (a share class's own CUSIP included).
- A delisted company’s eligible history is named by `search_instruments symbol=`; read only those datasets using its CIK or
  an unambiguous ticker no listed instrument holds today. Families absent from its datasets are refused. A ticker
  several delisted companies held answers with their CIKs: use one.
- Each hit has a `type`: `stock`, `etf`, `closed_end_fund` or `etn`, and the data families served for it
  (`datasets`). A listed stock goes to `get_company`, `get_financials`, `get_metrics`, `list_events`, `get_insider_trades`.
  An ETF or closed-end fund goes to `get_fund`: a fund has no financial statements or insider trades. An ETN has a
  profile, dividends, splits and holders only. Trust `datasets` over a guess about what a ticker serves.
- An ETF of `structure` `exchange_traded_trust` (GLD, IBIT) files no holdings report: its holdings are refused by
  name.
- A filer without a listing (a 13F manager, a fund trust, a pre-IPO issuer): `search_instruments` `scope=filers`.
- An unknown ticker answers with the three closest matches; a wrong-type subject ("SPY is an ETF: financials exist
  only for companies") names the tool that serves it. Follow that text instead of retrying.

## 2. Pick the tool

| The user wants | Call |
|---|---|
| Statements (income, balance sheet, cash flow), several companies in one snapshot | `get_financials` |
| Ratios, growth, CAGR, segments | `get_metrics` (`kind=segments`, `segment_id` for catalog categories; `metric` for statement metric ids) |
| Where one number comes from | `explain_fact` |
| Raw as-filed XBRL concepts, custom tags, dimensions or point-in-time raw facts | `get_xbrl_facts` (`query` to find concepts, then `concepts`, `filing` or `filed_since`) |
| Accounting footnote disclosures by topic, full note text or period-over-period note diffs | `get_notes` (topics in `invinite://catalog/note-topics` or `lookup_catalog catalog=note-topics`) |
| A company's, fund's or any filer's SEC filings, or every filer's newest ones / one filing's text | `list_filings` (no `symbol` = every filer, last 7 days), then `read_filing` |
| Which filings mention a topic | `search_filings` (2 base credits; narrow for relevant passages) |
| Profile, fiscal calendar, dividends, splits, people | `get_company` (`include=`) |
| A fund's profile, holdings, sector / country weights | `get_fund` |
| Who holds a stock or fund, 13F changes, a manager's portfolio | `get_holders` |
| Form 4 insider trades of a company, or of one insider by CIK or name | `get_insider_trades` |
| One insider: relationships, valued portfolio, changes, performance | `get_insider` |
| Congress trades (STOCK Act), one member with estimated portfolio | `get_politician_trades`, `get_politician` |
| Earnings-call calendar; one call's outline, transcript, Q&A, guidance | `list_events`, `get_event` |
| What was said on calls / in investor documents | `search_transcripts` |
| Company news, newsroom announcements | `get_news` |
| Credits left, plan | `get_account` (free) |
| Alerts, webhooks, end users | read with `call_api`; change with `prepare_change`, then `apply_change`; `resolve_alert_subjects` first (load `alert-setup`) |
| Anything else (IPOs, market holidays, insider holdings, fact vintages, debt maturity schedules, macro, people) | `search_endpoints`, then `call_api` |

Use the dedicated tool before `call_api`. `search_endpoints` is free and prints each operation's exact path, query
names and accepted values; `call_api` sends GET requests only, with those names (a date window is
`<field>.gte` / `<field>.lte`).

**US macro data** (CPI, PCE, GDP, payrolls, unemployment, jobless claims, Treasury yields): `call_api`
`operation_id=listMacroSeries` lists the series ids (every plan, the Free trial included); then `listMacroInflation`,
`listMacroGdp` or `listMacroLabor` with `query={series: "cpi_all_sa"}` for a history, `listTreasuryYieldCurves` for
daily curves, and each family's snapshot operation (`getMacroInflationSnapshot`, …) for the latest values. No company resolution is needed. Keep each value's
reference date, source and unit; a null tenor on the yield curve is no quote, not zero.

## 3. Periods and bases

- Companies report by **fiscal** period: a fiscal Q4 can end in the next calendar year, and fiscal years end in
  different months. Label every number with its fiscal period and period end date; say so when you compare companies
  with different year ends.
- `period` is `annual` (the default; `fiscal_quarter` 1 to 3 is refused with it), `quarterly`, `ytd` or `ttm`. For one
  quarter pass `period=quarterly` with `fiscal_year` and `fiscal_quarter`.
- `basis=standardized` (default) gives comparable metric ids (`is_total_revenue`); `basis=as_reported` gives the
  company's own XBRL concepts and labels. Read the resource `invinite://catalog/metrics` before choosing a metric id
  or naming what an id means.
- For a breakdown printed on the statement, such as Apple's Products and Services net sales, use `basis=as_reported`.
  `view=presentation` preserves the filed order and `key` aligns rows across periods. Summary and detailed expose
  the same breakdowns in `member_facts`. Presentation and detailed can identify a source cell with `accession`
  and `html_tag_id` when the cell is available.
- Point in time: `as_of=YYYY-MM-DD` returns what was known that day; `filing=<accession>` exactly one filing's
  rendering. Member rows follow the selected filing version.
- **Border between tools**: use `get_financials` for standard financial statements and comparable metrics; use
  `get_xbrl_facts` for figures our standardized metrics do not cover, custom filer tags, or multi-period dimensional
  breakdowns; use `get_notes` for accounting footnotes and period-over-period note diffs (never assume an empty topic
  result means no disclosure — read the topic caveat); use `read_filing` / `search_filings` for non-note filing prose
  such as risk factors (Item 1A) or MD&A (Item 7).

For segments, the catalog has 12 categories. Business-only additions are operating income, D&A, assets, goodwill
and capex; product/geography remain revenue-only. Assets and goodwill have annual/filed quarterly period-end
values, no TTM/YTD; a fiscal-Q4 row is available only where the enriched filing holds one. `currency` comes from
that row, not the catalog's nominal unit. `detailed=true` adds roles, reconciliation and member-link proof.
`follow_links=true` optionally adds one-hop rename/merge history marked `via_link`; never follow a split or sum
merge components implicitly. In follow mode only, `source_member` and `source_row_id` retain the original member
and derived segmented-row identity (not a raw SEC fact); combine the ID with target dimensions. See [references/financials.md](references/financials.md) before comparing these rows.

## 4. Read the answer

- `response_format=concise` (default) is a table with units and period labels; `detailed` is the JSON with every id
  (standardized fact ids, accessions and other lineage where available). Use it to inspect source or row identifiers.
- Lists page by cursor: while `has_more` is true, pass `next_cursor` as `cursor` with every other argument unchanged
  (but without `piece_from`: that one belongs to the page it continued).
  Stop paging once the question is answered.
- An answer too large for one result is never cut silently: `state: "partial"` with `truncation` keeps whole rows (or
  whole blocks of a filing passage) and gives the exact next call in `truncation.retry` (the same page with a smaller
  `limit`, the next block range, or `piece_from` for one long text, list or statement); follow it instead of the cursor,
  which is withheld then. Each continuation re-reads and re-bills the operation (a transcript is billed once: its further
  pages are free for 60 minutes), so stop once you have what you need, and
  ask for less up front (`metrics` of `get_financials`, one `section`). A part of `get_company`, `get_fund`, `get_event`,
  `get_insider` or `get_politician` with more rows names its own next call in `continuations`. `left_out` names members an
  answer does not carry and where they are. `result_too_large` asks for a narrower request.
- A `Coverage: pending` or `partial` line means the store is still filling: few or no rows are then not proof that
  something does not exist. Say the data is incomplete instead of "nothing found".
- An argument that the call would not use is refused, free of charge: `error.next` is the call without it. Read the remedy
  before you send that: it says where the argument does belong (another `kind`, `scope` or `include`).
- An error carries the API's own detail and remedy. A plan refusal names the plan the operation needs: tell the user,
  do not try other tools to get around it. Every plan, including the Free trial, and existing prepaid accounts can use the same ordinary reads and searches within their limits,
  including the financial screener and investor-document reads and search. Free gets 100 one-time credits and
  cannot manage or run alerts or webhooks, use WebSockets, or access Enterprise Bulk. Access does not grant display or redistribution rights. Audio, slide, download, alert and streaming delivery are bounded by daily per-account budgets.

## 5. Keep the cost down

- Every operation costs the credits its tool description states; most cost 1. Filing, transcript, investor document and news searches each cost 2 base credits. A 304 costs nothing; a filing search is waived only when there are no hits and no indexed filings.
  The four searches share a per-account cap (60 per rolling minute by default); honor the retry delay in a cap refusal.
  Transcript reads and the Screener cost 5 credits. Media routes past their daily budget answer 429 without a charge.
- Each `include` part of `get_company`, `get_fund` and `get_event` is its own billed operation: include only the parts
  the question needs.
- Several companies go into ONE call (`company=AAPL,MSFT,GOOGL`), not one call each.
- The catalog resources, `search_endpoints` and `get_account` cost nothing. Before a large pull, check the credits
  left with `get_account` and say so if the pull would not fit.

## 6. Answer

- Cite the ids the tools return: accession numbers (and block ids) for filings, event ids and `[m:ss]` timestamps for
  calls, news item ids with the publisher and link for news.
- Give the period, as-of date and source of every number; never add values from different sources or dates.
- Separate what the data says from your interpretation, and name what is missing.

## 7. Changes to the user's account

Only `prepare_change` and `apply_change` can change anything, and only the user's own alerts, end users and existing
webhooks. A prepared change runs once, after the user approved it; nothing you send is an approval. Creating or
deleting a webhook, its address and its secret are the user's own to handle. The `alert-setup` skill has the full flow.

## References

- [references/financials.md](references/financials.md): statements, point in time, ratios, growth, CAGR, segments,
  fact lineage, restatements and vintages.
- [references/filings.md](references/filings.md): listing, reading and citing SEC filings, full-text search, filers,
  IPOs and offerings.
- [references/earnings-calls.md](references/earnings-calls.md): the call calendar, the parts of a call, timestamps,
  guidance, transcript search, investor documents.
- [references/ownership.md](references/ownership.md): holders by source, 13F changes, fund holdings and weights,
  insider trades, insider and politician profiles, portfolios and holdings.
- [references/news.md](references/news.md): news items, announcements, news search and how to attribute them.
- [references/alerts.md](references/alerts.md): what alerts, webhooks and end users are, before reading or
  changing them.

Workflow skills of this server, for whole tasks: `financial-research`, `compare-companies`, `analyze-earnings-call`,
`earnings-preview`, `analyze-filing`, `what-changed-since-last-report`, `restatement-history`, `ownership-review`,
`alert-setup`.

Without a connected Invinite Data MCP server, load the `invinite-data-cli` skill: it maps every tool named here to an `invd` command.
