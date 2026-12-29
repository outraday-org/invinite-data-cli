---
name: invinite-data-cli
description: Use the invd CLI for Invinite financial data when no Invinite Data MCP connector is available or the user asks for the invd CLI, a shell command or a script — it maps every Invinite Data MCP tool to an invd command and gives the CLI grammar, output flags, exit codes and the full command reference.
allowed-tools: Bash(invd *)
---

# Invinite Data CLI (`invd`)

The `invd` CLI reaches the same Data API as the Invinite Data MCP tools and bills the same account. The other
Invinite skills (`invinite-financial-data`, the data guide, and the workflows such as `analyze-earnings-call`) are
written in MCP tool terms: when you work through the CLI, follow them and translate each tool with the table below.
Read [references/commands.md](references/commands.md) for one example of every command.

## Transport selection

1. Prefer the MCP tools when an Invinite Data connector is connected: call the domain tool matching the request.
   `search_endpoints` + `call_api` reach any operation without a dedicated tool.
2. Otherwise use the CLI (21.0 or later). Pass `--json` (or `--json a,b` for only the fields you need) for data you
   analyse, and read stdout and the exit code, never stderr.
3. Do not repeat a successful request over the other transport.

## MCP and CLI mapping

The tool roster of the MCP server 3.0 and the matching CLI commands. A connector that lists other tool names serves another
version; use whatever tools it lists, or the CLI. `call_api` takes an `operation_id` with that operation's own `path_params` and
`query` names, never a path; `search_endpoints query=…` finds the operation.

| Data need | MCP tool (v2 roster) | CLI |
|---|---|---|
| US inflation, GDP and income, employment, weekly claims or Treasury yields | `search_endpoints query="macro"`, then `call_api` | `invd macro series`, `invd macro inflation --series cpi_all_sa`, `invd macro gdp-snapshot`, `invd macro labor --series initial_claims_sa`, `invd macro yield-curve-snapshot` |
| What a ticker is (stock, ETF, closed-end fund, ETN) and what is served for it; find an instrument (also by CUSIP / ISIN) or filer | `search_instruments` | `invd instruments get TQQQ`, `invd instruments list -q apple`, `invd instruments list --cusip 543518104`, `invd filers list -q berkshire` |
| Company profile, fiscal periods, dividends, splits | `get_company` | `invd companies get\|fiscal-periods`, `invd dividends`, `invd dividends summary`, `invd splits` |
| Fund profile, holdings, weights (ETFs, closed-end funds) | `get_fund` | `invd funds get\|holdings\|weights`, `invd funds list --type etf` |
| Statements (standardized / as-reported; summary / detailed / presentation) | `get_financials` | `invd financials AAPL --basis … --view …` |
| Selectable stored statement renderings | `call_api operation_id=listFinancialFilings` | `invd filings financials AAPL --basis as_reported --period annual --all` |
| Debt maturity schedules a company printed in its 10-K / 10-Q filings | `call_api operation_id=listDebtSchedules` | `invd financials debt-schedules AAPL -p annual` |
| Ratios, growth, CAGR, segments | `get_metrics` | `invd metrics ratios\|growth\|cagr`, `invd segments list\|list-detailed` |
| Screen companies by latest metrics (5 base credits per page); the screen fields (every plan) | `screen_companies`; `call_api operation_id=listScreenFields` | `invd screen --filter sector:in:Technology --filter ratio_gross_margin_pct:gte:40`, `invd screen --columns is_total_revenue,ratio_gross_margin_pct --all --yes`, `invd catalog screen-fields --all` |
| Bulk Screener metrics export (CSV / CSV.GZ / Parquet, all plans, 1 credit / 1,000 values min 5) and incremental `--update` | `export_dataset` | `invd bulk export --dataset metrics --columns "*" --out .`, `invd bulk export --update metrics.csv` |
| Latest metrics of named companies side by side | `call_api operation_id=listMetricsMatrix` | `invd metrics matrix AAPL MSFT --metrics is_total_revenue,ratio_gross_margin_pct --basis annual` |
| Where a number comes from | `explain_fact` | `invd metrics explain`, `invd documents fact-places` |
| Every value filed for one XBRL fact (restatements, by filing) | `call_api operation_id=listFinancialVintages` | `invd metrics vintages AAPL -c RevenueFromContractWithCustomerExcludingAssessedTax -e 2024-09-28` |
| As-filed company XBRL concepts and facts over time (custom tags, dimensions, point-in-time) | `get_xbrl_facts` | `invd xbrl concepts AAPL -k numeric`, `invd xbrl facts AAPL -c us-gaap:Revenues -d year` |
| As-filed XBRL footnote disclosures by topic, full note Markdown and period-over-period note diffs | `get_notes` | `invd xbrl notes AAPL -t debt -f 10-K`, `invd xbrl note <note_id>`, `invd xbrl note-diff <note_id>`, `invd catalog note-topics` |
| SEC filings of a stock or a fund; per-filing numeric and text XBRL facts | `list_filings` | `invd filings list`, `invd filings facts <accession>`, `invd filings notes <accession>` |
| Read a filing or document version | `read_filing` | `invd filings get`, `invd documents get\|sections\|figure` |
| Full-text search of filings (2 base credits) | `search_filings` | `invd search filings` |
| Who holds a stock or a fund (13F, N-PORT, issuer files, 13D / 13G holders above 5 %), 13F changes, a manager's portfolio | `get_holders` | `invd holders list\|changes`, `--source 13dg`, `invd filers holdings\|holding-changes`, `invd filings holdings` |
| Form 4 insider trades, one insider across issuers | `get_insider_trades` (`company` or `owner`) | `invd insider-trades list\|get`, `--owner <cik>` |
| Form 3/4/5 insider holdings (by company or by insider) | `call_api operation_id=listInsiderHoldings` | `invd insider-trades holdings`, `--owner <cik>` |
| Latest reported insider positions and observations | `call_api operation_id=listInsiderPositions` | `invd insider-trades positions AAPL` |
| Find an insider by name; an insider's valued portfolio, its changes and time-weighted performance | `get_insider` | `invd insider-trades insiders jobs`, `insider-trades portfolio <cik\|name> --as-of`, `insider-trades changes`, `insider-trades performance` |
| Trades of members of Congress (STOCK Act), their estimated portfolios and performance | `get_politician_trades`, `get_politician` | `invd politicians trades P000197`, `politicians portfolio nancy-pelosi --as-of 2026-01-02`, `politicians performance` |
| Holders above 5 % (Schedule 13D activist / 13G passive), the amendment chain, the market's filings of one week | `call_api operation_id=listBeneficialOwnershipFilings` | `invd ownership beneficial`, `--filer <cik>`, `--type`, `--no-current`; without a company or `--filer`: the last 7 days |
| Planned insider sales (Form 144) and the Form 4 sales matching them (`executed_trades`) | `call_api operation_id=listInsiderSaleNotices` | `invd ownership sale-notices`, `--owner <cik>`; without a company or `--owner`: the last 7 days |
| Earnings-call calendar and history | `list_events` | `invd events list` |
| One event: outline, transcript, Q&A, stats, comparison, press release, slides … | `get_event` | `invd events get\|outline\|transcript\|transcript-text\|qa\|stats\|comparison\|press-release\|slides\|price-attribution` |
| Search transcripts and investor documents | `search_transcripts` | `invd search transcripts`, `invd search investor-documents` |
| Grouped search across earnings calls or SEC filings (one row per event/accession) and cross-source evidence | `search_endpoints` + `call_api` (`searchTranscriptGroups`, `searchFilingGroups`, `getDiscoveryEvidence`) | `invd discovery transcripts`, `invd discovery filings`, `invd discovery evidence` |
| News items, text, announcements, news search | `get_news` | `invd news list` (omit company for the seven-day market window), `invd news get\|text\|announcements`, `invd search news` |
| Account and usage | `get_account` | `invd me show\|usage` |
| Check alert subjects before creating a rule | `resolve_alert_subjects` | `invd alerts resolve-subjects --body '{…}'` |
| Valid values with their ids (metrics, sections, forms, event types, KPIs, alert types …) | `lookup_catalog` | `invd catalog metrics`, `invd catalog sections --form 10-K`, … |
| Read alerts, their events, webhooks and end users | `call_api` (`listAlerts`, `listAlertEvents`, `listWebhooks`, `listAlertUsers` …) | `invd alerts list\|get`, `invd alert-events list\|get\|tail`, `invd webhooks list\|get\|deliveries`, `invd alert-users list\|get`, `invd me alert-user-defaults-get` |
| Change alerts, end users or an existing webhook | `prepare_change`, then `apply_change` after the user approved | `--dry-run` first, then `invd alerts create\|update\|pause\|resume`, `invd alert-users update\|pause\|resume`, `invd me alert-user-defaults-update`; what only the user runs is below |
| Hosted chartlang scripts, indicator templates | `call_api` (`listScripts`, `listAlertTemplates`) | `invd scripts list\|get\|upload\|delete`, `invd script-versions list`, `invd alert-templates list` |
| Any other operation | `search_endpoints` + `call_api` | `invd api GET /v1/…` |

`lookup_catalog` and the MCP resources `invinite://catalog/metrics`, `invinite://catalog/sections`,
`invinite://catalog/event-types`, `invinite://catalog/forms` and `invinite://catalog/document-kinds` are the catalogs (`invd catalog metrics`, `invd catalog sections`, `invd catalog event-types`, `invd catalog forms`,
`invd catalog document-kinds`); `invd catalog exchanges` and `invd catalog sectors` list the exchanges and sectors.
The server's prompts are `analyse_earnings_call`, `compare_companies`, `summarise_10k_risk_factors`, `earnings_preview`,
`ownership_and_insiders`, `what_changed_since_last_report` and `restatement_history`.

## Prerequisites

### MCP

Connect `https://api.data.invinite.com/mcp` with OAuth and sign in to the Invinite Data account to be billed. Leave the
OAuth client ID and secret empty (the client registers itself by
Client ID Metadata Document or Dynamic Client Registration, with PKCE). `invd agent-setup` writes the connector for
Claude Code or Codex in one step.

### CLI

Install with `npm install -g @invinite-org/invinite-data-cli`, then run `invd auth login`. The key is resolved in this
order: `INVD_API_KEY` > `INVINITE_DATA_API_KEY` > `./.env` (either name) > OS keychain > `api_key` in
`~/.config/invinite/invd.toml`.
`invd auth status` shows which key is active and whose account it is (free).

An auth failure exits 4: reconnect the MCP connector, or tell the user to run `invd auth login` (or set
`INVD_API_KEY`; keys at https://data.invinite.com/keys).

## The CLI grammar

- Noun-verb: `invd <group> <action>`. `list` is each group's default action, so `invd filings AAPL --form 10-K` equals
  `invd filings list AAPL --form 10-K` and `invd events AAPL` lists Apple's calls.
- The first positional is the natural key: a symbol; `invd instruments get <symbol>` says what it is (`stock`, `etf`,
  `closed_end_fund`, `etn`) and which data families are served for it. Company commands take a company's ticker or
  CIK (several allowed: `invd financials AAPL MSFT`); a fund (SPY, TQQQ) is no company and answers one `not_covered`
  error naming what IS served for it. `filings`, `dividends`, `splits` take any instrument; `invd holders` takes ONE
  symbol. Member commands take the member id (`invd companies get AAPL`, `invd funds get SPY`,
  `invd filings get 0000320193-26-000026`, `invd events transcript <event_id>`).
- Every command that takes an `event_id` also takes a company plus a fiscal period: `invd events transcript NVDA 2026Q3`
  resolves the event through `GET /v1/events` (one extra credit; the resolution is noted on stderr).
- Flags are the API parameters with dashes (`fiscal_year` → `--fiscal-year`, `filed_at[gte]` → `--filed-at-gte`).
  `invd <group> <action> --help` lists them with the API's descriptions, the credit cost and plan, and the row fields.
- All subscriptions, the Free trial (100 credits once) and existing prepaid accounts share ordinary reads,
  searches, and bulk data (exports and ready-made SEC files). Credits, rate limits and licensing still apply. Alerts
  and webhooks need a paid plan (Lite and up), and the WebSocket Pro or Enterprise.
- Delivery has daily limits per account: alert matches (Lite 1,000, Standard 10,000, Pro and Enterprise 50,000 per UTC
  day; delivery attempts three times that), audio, slides and documents, SEC mirror files and Bulk downloads; live
  audio allows 4 concurrent sessions. A 429 `rate_limited` here charges nothing: report the `Retry-After` wait (often
  until the next UTC day) instead of retrying. An ordinary read past a budget answers without the file link.
- `invd api` calls any path the tree lacks: `invd api GET /v1/filings?symbol=AAPL --paginate --jq '.data[].accession'`.

## Output, pagination and cost

| Flag | Effect |
|---|---|
| `--json` / `--json a,b` | exactly one JSON object on stdout, a failure included / with only those fields of each row (listed in `--help`) |
| `--jsonl` / `--jsonl a,b` | lists: `{"type":"row","data":{…}}` per row, then one last record `complete`, `partial` or `error` |
| `--output table\|plain\|json\|jsonl\|csv`, `--plain` | explicit format (default: table on a terminal, tab-separated when piped) |
| `--jq <expr>` | filter the JSON |
| `--fields a,b` | server-side prune where the operation supports `fields=` |
| `--limit`, `--cursor` | page size; the previous page's `next_cursor`, with the SAME filters |
| `--all`, `--max-pages <n>` | every page, each billed, at most 1,000 unless `--max-pages` says otherwise: one object with `--json`, records with `--jsonl`, else the raw rows as JSONL (CSV with `--output csv`) |
| `--dry-run` | the request plan and credit estimate; sends nothing |
| `--show-cost` | the credits the command cost, on stderr (or `INVD_SHOW_COST=1`) |
| `--yes`, `--no-input` | accept the cost of a costly `--all` walk / never ask, fail instead. Neither confirms a delete, a secret rotation or a test |
| `--save <file>` | save the file a response points to (transcript PDF, audio, news PDF, investor document, a bulk data file); size and SHA-256 verified; the bulk downloads also take `--out <dir>` (saved under the file's own name) |

Data is on stdout; progress, cost, coverage notes and messages for people on stderr, so `--json` output stays clean. When a response's
`meta.coverage` is `pending` or `partial`, few or no rows are not proof that something does not exist: say the data is
incomplete instead of "nothing found".

`Latest processed filing` is a maximum successful filing date, not a complete-through guarantee. It can appear on
complete answers too. The holders overview labels it only for its 13F section; that coverage can describe the whole
quarter. A 13D / 13G or Form 144 answer (`ownership beneficial|sale-notices`, `holders --source 13dg`, the overview's
13D / 13G section) that is still loading prints `Complete from: <date>` (`meta.coverage_start`): older filings may be
missing. Changes omit comparisons without reliable current/prior snapshots or amounts. Ending pagination does not
make partial coverage complete, and future arrivals are uncertain.

13F history: `--period-end-gte` / `--period-end-lte` (quarter ends) on `holders --source 13f`, `holders changes` (one
`--filer` at most), `filers holdings` and `filers holding-changes` return every quarter of the range, newest first.
The stderr `range:` note names each quarter that is not complete; a pair marked `comparison unavailable` has no
change rows, so never read it as a sale. The note goes to stderr in every format; with `--json` read `meta.periods`.
Each page is one call; 13F history is still being loaded (to 8 quarters) and a quarter not loaded yet reads
`quarter_unavailable`: keep ranges to the quarters you need. On the two changes operations, `--comparison previous_available`
opts in to comparing against the previous available report; the default is unchanged. Reuse the same filters with the cursor,
and start a fresh walk without the cursor if the API requires restarting.

For insider positions, use one page for the full-filter summary and pin, and a walk
for rows. The unresolved count is available even when the page is empty.
`--include-unresolved` adds issue records separately. Use the list record's `id`
and `meta.snapshot` for detail and source observations. On `restart_required`,
start the list without either token and replace any partial output.

```bash
invd insider-trades positions AAPL --jq '.meta.summaries[].totals'
invd insider-trades positions AAPL --all --jq '.data[]'
invd insider-trades position opaque-position-id --snapshot opaque-signed-snapshot --json
invd insider-trades position-observations opaque-position-id --snapshot opaque-signed-snapshot --all
```

Before a large pull (`--all`, many companies) check what is left with `invd me usage --json` (free) and estimate
with `--dry-run`. If the pull would not fit, say so before starting it. All four full-text searches have a base cost of
2 credits per request; the estimate is not the final settled debit.
Filings, transcripts, investor documents and news search share a separate limit of 60 requests per account per minute.
A search cap 429 `rate_limited` or admission 503 `unavailable` charges no credits; wait for `Retry-After` before
retrying. The CLI applies its bounded retries during `--all` pagination.

Exit codes: 0 ok, 1 refused or failed, 2 usage (incl. `invalid_parameter`, `unknown_parameter`, `cursor_mismatch`, or
a needed answer under `--no-input`), 3 not found (`not_found`, `not_covered`), 4 auth required, 5 download integrity,
6 credits exhausted or plan required (`plan_required`, `insufficient_credits`), 7 partial (an `--all` cut by a failure or by
`--max-pages`: resume with `next_cursor`; a batch in which some items were refused: read `results[].error`), 130 / 143 interrupted.

A failure under `--json` is `{"ok":false,"error":{…}}` on stdout. Follow `error.action`, never the wording:

| `action` | Do |
|---|---|
| `edit` | correct the arguments named in `errors[]` (`suggestion` is offered, never applied) and send a new call |
| `discover` | look the right id or the current state up first |
| `wait` | wait `retry_after_ms`, then repeat only when `retryable` is true |
| `authenticate` | tell the user to run `invd auth login` |
| `ask` | let the user decide; do not pick for them |
| `stop`, or one you do not know | stop and tell the user `detail` and `remedy` |

`error.origin` is `api` (the API refused; quote `request_id` for support) or `cli` (`invd` itself: a wrong argument, no answer, a
failed download, a script that did not compile). A cut `--all` keeps its
rows in `data` with `has_more: true` and the exact `next_cursor`: go on from there, never from the start. `outcome_unknown` means a
write may have run: read the resource back, never send it again blindly.

### What only the user runs

Deletes (also `op: "delete"` in `alerts batch`), `webhooks rotate-secret`, `webhooks test` and `alerts test` ask a person at a terminal; for you they exit 2 with
`code: "approval_required"`, whatever the flags, `invd api` included. Show the user the `--dry-run`, give them the command to run in
their own terminal, and wait. Creating a webhook or changing its address is theirs too: it decides where their data goes. Never
reach these operations another way (curl, an SDK, a script), and never approve a change an assistant prepared.

## CLI specifics the MCP-oriented skills do not cover

- **Statements**: `invd financials <company…>` is one command over six operations: `--basis standardized|as-reported`,
  `--view summary|detailed|presentation`, `-s, --statement`, `-p, --period` (without it: `quarterly` when
  `--fiscal-quarter` is 1–3, else `annual`), `--fiscal-year-gte` / `--fiscal-year-lte`, `--as-of`, `--filing`,
  `--metrics` (only the listed metric ids or XBRL concepts), `--reported-only` across **all six variants**
  (standardized and as-reported: keeps only `quality === "reported"` plus structural ancestors), and `--display-sign
  cash_flow_direction` on `--basis as-reported` only.
  Every numeric value carries `quality` (`reported`, `calculated`, `estimated` or `null` for insufficient proof),
  `source_kind`, `proof_status`, `reason_codes`, `unit_kind`, `unit`, `currency` and `scale`. Detailed views and
  `invd metrics explain` attach canonical `formula` (`expression`, `operands`, `method`, `result`, `rounding`,
  `uncertainty`) and `source_cell` coordinates; legacy `derived`, `formula_str` and `formula.members` are removed.
  As-reported statements include the breakdown rows a filing prints (Products / Services, or EPS per share class):
  in JSON they are tree nodes with `dimensions` (presentation) or the `member_facts` list (summary, detailed), and
  `key` identifies a line across periods. Examples:
  - Domestic standardized reported-only: `invd financials AAPL -s income-statement --reported-only --json`
  - As-reported breakdown: `invd financials FVAV --basis as-reported --view presentation -s income-statement --fiscal-year 2026 --fiscal-quarter 3 --json`
  - Foreign annual (20-F, original reporting currency such as EUR): `invd filings ASML --form 20-F --limit 1 --json` and
    `invd financials ASML -p annual --view detailed --json`
  - Foreign interim (qualified 6-K, original reporting currency): `invd filings SPOT --form 6-K --limit 5 --json` and
    `invd financials SPOT -p quarterly --view detailed --json`
- **Debt maturity schedules**: `invd financials debt-schedules <company>` is a subcommand beside the statement selector,
  for ONE company (a second one is a usage error). The table prints one line per printed bucket (report date, form,
  status, table scope, row, bucket, exact amount, currency; a printed dash reads `printed dash`, never zero; a filer
  subtotal row reads `(subtotal)`, so do not add it to its parts); `--json`
  keeps each filing's `accession`, `source_url` and concepts. Narrow with `-p annual|quarterly`, `--period-end-gte` /
  `--period-end-lte` (at most 3,660 days) or `--accession`. Example:
  `invd financials debt-schedules AAPL --accession 0000320193-18-000145 --json`.
- **Lineage**: `invd metrics explain "<fact_id>"` (optional `--as-of YYYY-MM-DD` or `--filing <accession>`, `--max-depth`,
  `--max-members` for bounded historical proof), `invd documents fact-places --fact <fact_id>`,
  `invd metrics vintages AAPL -c RevenueFromContractWithCustomerExcludingAssessedTax -e 2024-09-28` (`--period-start`,
  `--member` narrow it). Terminal `invd metrics cagr` tables include `quality` and `reason_codes` and prefix estimated
  numeric CAGRs with `≈`.
- **Metrics history**: `invd metrics ratios`, `invd metrics growth`, `invd metrics cagr`, `invd segments list` and
  `invd segments list-detailed` take `--as-of YYYY-MM-DD` or `--filing <accession>` (never both); `invd screen` and
  `invd metrics matrix` take only `--as-of`.
  Missing history is a gap (fewer companies, or `meta.coverage` `partial` / `pending`), never a current value: report
  it, and do not fill it from an undated read. Example:
  `invd metrics ratios AAPL -p annual --as-of 2025-01-31 --json`.
- **Segments**: `invd segments list AMZN -p annual --segment-id seg_operating_income_business_segment --json`
  selects one of twelve catalog categories; `--metric` selects its statement metric instead. Without `--segment-id`,
  all categories remain eligible. `list` carries currency; `list-detailed` adds roles, reconciliation
  and link evidence. `--follow-links` opts into proved rename/merge history; splits are not followed and merger
  components stay separate. New metrics are business-only; assets/goodwill are period-end, never TTM/YTD.
  Following-only `source_row_id` is a derived segment-row ID, not a raw fact citation; combine it with target
  dimensions and retain `source_member`/`via_link` when pivoting.
  `--fiscal-quarter 1-4` reads one quarter, only with `--fiscal-year-gte` = `--fiscal-year-lte` and `-p quarterly`,
  `ytd` or `ttm` (else 400):
  `invd segments list AAPL -p quarterly --fiscal-year-gte 2026 --fiscal-year-lte 2026 --fiscal-quarter 4 --json`.
- **Filings**: `invd filings get <accession> --expand documents` gives each document's `version_id`;
  `invd documents sections <version_id>` lists its sections and blocks; `invd documents get <version_id> --blocks b12-b40`
  reads them.
- **Calls**: `invd events outline <event_id>` (topics and question titles with times, 1 credit; AI-generated wording, never
  quote a title as the speaker's words), `invd events transcript <event_id> --layer cleaned` (turns with `start_ms`, long ones with
  `paragraph_offsets`: generated breaks, the words are the speaker's; `-v <version>` for an older version), `invd events transcript-text <event_id> --split sections` (prepared remarks and Q&A apart),
  `invd events comparison <event_id> --prior <event_id>`, `invd guidance NVDA`,
  `invd guidance kpis NVDA --event <event_id>`.
- **Files**: `--save <file>` stores what a response points to (transcript PDF, audio, news PDF, investor document),
  size and SHA-256 verified. Never pass it unless the user asked for a file.
- **Bulk data** (all plans; `metrics` exports map to MCP `export_dataset`; ready-made SEC bulk files are CLI/REST/SDK only):
  `invd bulk export --dataset metrics --columns "*" --out .`, `invd bulk export --update metrics.csv`, `invd bulk files --dataset f13 --kind parsed`, `invd bulk download <file_id> --out <dir>`, `invd bulk export --dataset f13 --company AAPL --from 2026-01-01 --to 2026-06-30 --out <dir>` (`--out` / `--save` imply `--wait`, polling starts at 2 s).
  Exports cost 1 credit per 1,000 values (min 5; 0 for an empty update) and ready-made SEC files cost 1 credit per MB.
  The signed download URL is a **1-hour** credential and prints as `<hidden: …>`; never use `--print-url` (or `invd api` on a download path) to put it in an answer. Export files are kept for **24 hours** (re-issuing a link for a paid file is free).
  **Refresh a saved metrics file with `invd bulk export --update <file>`, never by ordering a new full export.**
  Update contract: (1) send `update_of` = last applied `export_id` (server reuses columns, basis, companies, `include_delisted`); (2) returns only changed rows (`kind: update`, `invinite-metrics-changes-…`, possibly zero rows); (3) whole rows for each changed company; (4) leading `change` column (`upsert` replace/append by `cik`, `remove` delete by `cik`); (5) keep the new `export_id` as next `update_of` (idempotent even after skipped days); (6) 1 credit / 1,000 `upsert` values (min 5), 0 for no upserts or `remove` rows; (7) latest values only, within 60 days on your own finished metrics export (price-based fields change daily — keep them in a small separate full export).
  Each download and each new export counts against a daily limit (Free trial: 5 exports/day), so download only what the user asked for.
- **Alerts**: `invd alert-events tail` follows new events live as JSON lines (no MCP equivalent);
  `invd alerts batch --body-file alerts.json` upserts many alerts by `client_reference_id`; a delete and a test need the user
  at a terminal ("What only the user runs"). The `alert-setup` skill walks through choosing a type, a webhook, testing and changing an alert.
- **Hosted chartlang scripts** (CLI and REST only): `invd scripts upload ema-cross.chart --json` compiles server-side
  and prints the version (`scv_…`, the alert's `script_version_id`), its `alert_ids` (what `condition.alert_ids` may
  name) and each diagnostic as `file:line:column severity message`; a compile error exits 1 (the version is stored with
  `status: error` and no alert can use it). Show the user the diagnostics, fix the source, upload again with
  `--script <scr-id>`. Sources are ≤ 200 KB and may import only `@invinite-org/chartlang-core`; a script keeps at most
  20 versions. `invd script-versions list <script-id>` lists the versions and their plot slot ids.
- **End users**: `invd alert-users batch` maps the user's customer tiers (≤ 500 upserts, one result each);
  `invd me alert-user-defaults-update --max-active-alerts 10` sets the account defaults.
- **Catalogs**: `invd catalog metrics`, `invd catalog sections --form 10-K`, `invd catalog event-types`,
  `invd catalog forms`, `invd catalog document-kinds`, `invd catalog exchanges`, `invd catalog sectors`,
  `invd catalog note-topics`, `invd catalog screen-fields`.
- **Screen filters**: `invd screen` repeats `--filter field:operator[:value]` (1 to 20) for flat AND filters. The operator follows the
  complete field, suffix included (`growth_total_revenue:yoy:gt:10`, `cagr_total_revenue:5y:between:0,20`); `in` /
  `not_in` take a comma list, `between` two inclusive bounds, `is_null` / `not_null` no value. Typed fields (from the API
  contract, listed with their operators by `invd catalog screen-fields`) take text (`country_code:in:US,CA`), `true|false`
  (`is_spac:eq:false`), `YYYY-MM-DD` (`list_date:gte:2020-01-01`) or a SIC range of whole numbers
  (`sic:between:3570,3579`); any other key is a numeric catalog key (`closing_price_to_earnings_ratio:lte:15`, `market_rsi_14d:lt:30`). A malformed filter exits 2 before any request.
  For grouped AND/OR logic (`where`) or a value holding `:` or `,`, pass JSON with `--body <json>`, `--body-file <path>`, or stdin (`--body-file -`).
  Never combine `--filter` (or `"filters"`) with `"where"` — `invd` refuses both forms locally with exit 2 before sending a request.
  To walk the whole universe without predicates, omit both `--filter` and `"where"` and pass `--columns` (1 to 30 fields): an unsorted latest `--all` walk defaults to CIK order, `--consistency relaxed`, and `--limit 200`, confirms before cumulative spend exceeds 50 credits unless `--yes`, and prints page count and actual credits to stderr.
  Shared flags such as `--basis`, `--columns`, and `--sort` merge into the JSON body; `--json` returns one page (with `next_cursor`), `--cursor <token>` resumes with the same body, `--all` resends the same body across every page (one object with `--json`), and `--dry-run` previews without sending a request. Growth is in percentage points there (10 = 10 %), a fraction
  (0.10) on `invd metrics growth`.

## Common patterns

### Comparing companies

```bash
invd catalog metrics --json
invd companies get AAPL --json
invd financials AAPL MSFT GOOGL --fiscal-year 2025 --json
invd metrics ratios AAPL MSFT GOOGL -p annual --category profitability,valuation --json
invd metrics cagr AAPL MSFT GOOGL -p annual --horizon 5 --json
```

### Screening, then comparing the hits

```bash
invd catalog screen-fields --all --json key,kind,unit,operators,supported_bases
invd screen --filter sector:in:Technology --filter ratio_gross_margin_pct:gte:40 --basis ttm --sort=-ratio_gross_margin_pct --dry-run
invd screen --filter sector:in:Technology --filter ratio_gross_margin_pct:gte:40 --basis ttm --sort=-ratio_gross_margin_pct --json
invd screen --body-file screen.json --basis ttm --dry-run
invd screen --body-file screen.json --basis ttm --json
invd screen --body-file screen.json --basis ttm --cursor <next_cursor> --json
invd screen --body-file - --all
invd metrics matrix AAPL MSFT --metrics is_total_revenue,growth_total_revenue:yoy,cagr_total_revenue:5y --basis annual --json
```

### The latest quarter

```bash
invd financials AAPL --period quarterly --limit 1 --json
```

### Who owns a stock, and who is buying

```bash
invd holders AAPL --source 13f --limit 50 --json
invd holders AAPL --source 13dg --json
invd holders changes AAPL --type new,added --json
```

### What is this ticker, and what does a fund hold

```bash
invd instruments get TQQQ --json type,structure,datasets
invd funds holdings TQQQ --limit 10 --json
invd holders TQQQ --json
```

### Reading an earnings call

Resolve the call, then read from the cheapest source to the most detailed. The outline comes first: it says what the call
covers and where. A call without one answers `not_found`; go on with the next line then.

```bash
invd events NVDA --status ended --sort -scheduled_at --limit 1 --json event_id,fiscal_year,fiscal_quarter,has_transcript
invd events outline <event_id> --json
invd events press-release <event_id> --json
invd guidance NVDA --event <event_id> --json
invd events qa <event_id> --json
invd events comparison <event_id> --json
invd search transcripts "data center revenue" --event <event_id> --mode literal --json
invd events transcript-text <event_id> --json
```

### Reading a filing section

```bash
invd filings AAPL --form 10-K --limit 1 --json accession,filing_date
invd filings get 0000320193-26-000026 --expand documents --json
invd documents sections <version_id> --json
invd documents get <version_id> --blocks b12-b40 --json
```

### Search across companies

```bash
invd news list
invd search news buyback
invd search news buyback --company AAPL,MSFT
invd search transcripts "gross margin"
invd search transcripts "gross margin" --company AAPL,MSFT
```

Search one company, a comma list of up to 50, or omit `--company` to search every company. News search defaults to 365 days and allows up to 731. Transcript search without a company or event defaults to 365 days. Both return one page of up to eight hits. For common keywords, news ranks the newest 5,000 matching passages. Transcript search ranks the newest 1,000 when searching every company or more than ten companies without an event. Narrow the search for more specific hits. A disabled search returns 503 until it is enabled. For a temporary search failure, retry once after the `Retry-After` delay.

### What a company announced

```bash
invd news announcements NVDA --announced-at-gte 2026-11-01 --json
invd news NVDA --published-at-gte 2026-11-01 --json
invd news text <id> --json
```

Answer with the publisher, date and link of each item.

## Tips

- Use `--json` (or `--json a,b`) for data you analyse; tables are for people.
- Use `--all` sparingly and `--dry-run` first: some lists hold thousands of rows.
- Tickers and CIKs are interchangeable as the company positional; a CIK also reaches a filer without a listing
  (`invd filers get 0000102909`).
- Fiscal periods follow the company's fiscal calendar: a fiscal Q4 can end in the next calendar year.
- Keep `meta.coverage` in mind: `pending` / `partial` means the answer is incomplete.



## IPO financial statements

Find an offering ID with `invd ipos list --stage registered --json ipo_id,issuer_name,has_financials`.
Use that exact ID, not a ticker, in `invd ipos financials <ipo-id> --statement income --json` (or add
`--basis standardized --reported-only --with-formula` for offering-scoped standardized proof, or `--as-of YYYY-MM-DD`
for a historical cutoff; never combine `--filing` and `--as-of`). The statement filter is
`income`, `balance` or `cash_flow`; omit it to read all statements. Omit `--filing` for the current publication, or
pass a retained accession from that offering. Cite period dates and each source accession. This workflow covers
structured registration statements (S-1, S-1/A, F-1, F-1/A) separately from `invd financials` and never feeds
`invd screen`; cite each period's `currency` (an ISO 4217 code, not always USD) and `quality` with its values.

`has_financials: false` is confirmed absence; null or a missing field is not. Pending or partial coverage with no
periods is not confirmed absence. Exit 3 with problem `meta.reason: no_structured_statements` is a coverage refusal;
503 `unavailable` is an outage. The problem is the `error` of the `--json` object. When projecting on the server, use
`--fields periods,meta,coverage_gaps` to keep known gaps and coverage; an omitted gap list does not prove complete
coverage. Keep `undated_positions` as separately cited display evidence, even when it is all that is returned
while coverage is pending. Do not assign those amounts a date, combine them with dated facts, or total them.

## Filed-row and IPO alerts

Use `invd alerts create --help --type <type>` before constructing a rule. `insider_trade` matches one transaction's
side, owner, role and value; `holder_change` matches a manager's change for one security; `beneficial_ownership`
matches one reporting person in a 13D/13G; `insider_sale_notice` describes proposed Form 144 sales. A filing rule's
insider_trade category instead reports filing arrival. `ipo_stage` follows non-trading registration stages and
may omit companies for a market-wide rule; holder_change requires subjects. Insider derivatives default off; beneficial-ownership amendments default on. Crossing requires min_percent_of_class and a known predecessor; unknown values cannot pass a numeric filter.

Preview with `invd alerts create --type insider_trade --symbols AAPL --sides buy --min-value-usd 10000 --dry-run`
or `invd alerts create --type ipo_stage --stages registered,priced --dry-run`. Use STANDARD for insider/ownership/
sale-notice rules, PRO for holder changes and LITE for IPO stages. Read the API's refusal instead of inferring
coverage from a ticker. The user configures the webhook first and runs `invd alerts test <alert-id>` to test it.

## Select a filing rendering

Use `invd filings financials AAPL --basis as_reported --statement income-statement --period annual --all` to list
stored renderings, including superseded history. Preserve partial/pending coverage. Send a returned accession
unchanged to `invd financials AAPL --basis as-reported --statement income-statement --period annual --filing <accession> --json`.
Inventory uses wire basis `as_reported`; the existing selector uses `as-reported`. Value-source accessions can differ
from rendering identity. The rendering includes comparison periods and applicable derived figures; `--reported-only`
controls derived values. `--as-of YYYY-MM-DD` separately selects the latest rendering per period known that day,
potentially across filings. Table dates and selected filing do not define inventory membership.
