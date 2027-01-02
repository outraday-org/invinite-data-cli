# @invinite-org/invinite-data-cli

`invd` is the command-line interface for the [Invinite Data API](https://invinite.com/docs/data-api/overview) (v2):
every exchange-traded US instrument (stocks, ETFs, closed-end funds, ETNs) with its type and the data served for it,
operating companies and every SEC filer, standardized and as-reported financial statements, ratios, growth and CAGR,
segments, SEC filings and immutable document versions, earnings calls (transcripts, Q&A, guidance, slides, audio),
fund holdings and weights, who holds a stock or a fund (13F, N-PORT, ETF issuer files), insider trades, IPOs and
Form D offerings, news and full-text search — from your terminal, a script or an AI agent.

```bash
invd instruments get TQQQ
invd financials AAPL --period quarterly --limit 4
invd filings AAPL --form 10-K
invd events transcript AAPL 2026Q3
invd funds holdings SPY
invd holders NVDA --source 13f
invd search filings "supply chain risk" --symbol AAPL
```

Version 21.0 gives scripts one output contract: `--json` is exactly one object, errors included
([Changes in 21.0.0](#changes-in-2100-one-output-contract-for-scripts), breaking). Version 6.0 keeps the 5.0 commands and
follows the conventions shared with the Web CLI `inv`: one exit-code table (not found 3, partial 7, interrupted 130 / 143), a
three-line error with the API's remedy, and the config file in `~/.config/invinite/invd.toml`. Version 7.0 replaces webhooks with alerts
([Upgrading from 6.x](#upgrading-from-6x)). Version 8.0 follows Data API 7.0: instruments, funds and one holders
command ([Changes in 8.0](#changes-in-80)). Coming from 5.x, read [Upgrading from 5.x](#upgrading-from-5x); from 4.x,
[Upgrading from 4.x](#upgrading-from-4x); from 3.x, [Upgrading from 3.x](#upgrading-from-3x).


## Changes in 23.5.0

CLI **23.5.0 / plugin 0.74.6** adopt the Data API **22.7.0** contract (tag `deploy/22.7.0`, additive; skills pinned there): with `--json`, a search hit of `invd instruments list --q` and `invd companies list --q` names in `matched_former` the former name it was found by, and a resolved alert subject names the listed company that goes on for an old CIK (`successor`). The tables are unchanged.

## Changes in 23.4.0

CLI **23.4.0 / plugin 0.74.5** adopt the Data API **22.6.1** contract (tag `deploy/22.6.1`; skills pinned there): a search (`--q`) finds a company by its everyday, former or brand name and lists the best match first. 13F holdings answers carry `meta.cover` (what the cover page states). Guidance for earnings per share whose call names no kind reads "EPS (basis not stated)", not GAAP.

## Changes in 23.3.0

CLI **23.3.0 / plugin 0.74.4** adopt the Data API **22.5.0** contract (tag `deploy/22.5.0`, additive; skills pinned there): a trade that several insiders report counts once. `invd insider-trades summary` ends with lines over all persons (`totals`), and every insider trade row has `trade_id`: rows with the same value are one trade.

## Changes in 23.2.0

CLI **23.2.0 / plugin 0.74.3** adopt the Data API **22.4.0** contract (tag `deploy/22.4.0`, additive; skills pinned there): every insider trade row has `share_class`. `invd insider-trades` and `invd insider-trades summary` show it as a column: never add shares of different classes. An option, warrant or convertible has none (`not shares` in the summary).

## Changes in 23.1.0

CLI **23.1.0 / plugin 0.74.2** adopt the Data API **22.3.0** contract (tag `deploy/22.3.0-mcp-5.3.1`, additive; skills pinned there): `invd screen --companies NVDA,AMD` screens only the named companies and the answer names those that are left out; each screen field says whether a past day is offered (`past_day`). Examples corrected: news dates are date-times, document blocks are `b00012-b00040`.

## Changes in 23.0.2

CLI **23.0.2 / plugin 0.74.1** adopt the Data API **22.2.0** contract (tag `deploy/22.2.0`, additive; skills pinned there): a past-day screen or matrix says in `meta.coverage.left_out` how many companies it leaves out and why.

## Changes in 23.0.1

CLI **23.0.1** adopts the Data API **22.1.1** contract (tag `deploy/22.1.1`, additive): `events list --date-kind estimated` lists expected days of the next call, and paid plans have no daily limit on files and no limit on the WebSocket.

## Changes in 23.0.0

CLI **23.0.0 / plugin 0.74.0** adopt the breaking Data API **22.0.0** contract (tag `deploy/22.0.0`; skills pinned there): removed fields, `--kind` replaces `--side` on insider trades, filing documents are read by accession and file name.

## Changes in 22.6.0

An alert on automatic support / resistance zones is not evaluated while its instrument has too few closed bars. It stays
`active`, and until now nothing said so. `invd alerts create`, `update`, `get` and `resume` now print one line on stderr:

```text
note: not evaluated yet: 29 of 277 bars of history. The alert starts by itself once the bars exist.
```

`invd alerts list` prints one line with the number of waiting alerts (with `--all`, over every page). `--json`, `--jsonl`,
CSV and `--jq` print no note; the alert object has the new field `hold` (`reason`, `required_bars`, `available_bars`,
`checked_at`), a new column in CSV. `hold: null` does not promise enough history: after a create or a changed condition the
next bar close can still set it. On any status but `active` the value can be old.

Also in this release, from the Data API 21.5.1 to 21.7.1:

- New command `invd insider-trades summary AAPL`: the insider transactions of a period (default: 12 months) summed per
  person and transaction code, by company or `--owner`, `--kind purchase,sale`. The table has one line per person and code.
- `invd insider-trades list`: `--transaction-date-gte` / `-lte` count a row without a trade day by its filing's
  `period_of_report`; such rows were left out before.
- Plugin 0.73.0: the `alert-setup` skill explains the wait; the CLI skill and the data agent name the tools of Data MCP
  server 4.5.

## Changes in 22.5.3

The CLI carries the Data API 21.5.1 contract: a proven resale by a listed company is no entry of the IPO list.
No command or flag changed.

## Changes in 22.5.2

Plugin 0.72.0 follows Data MCP server 4.2.3: the server no longer serves the skill `analyze-earnings-call` (since 4.2.1
one `get_event` call answers the whole call), so the plugin ships three skills. `invd plugin install` and `uninstall`
remove the installed copy, the OpenCode command included; a skill or command of your own with that name stays. No
command or flag changed.

## Changes in 22.5.1

Plugin 0.71.1: the CLI skill says which MCP server versions have the bulk export (`export_dataset` from 4.3.0 on; with
an older server use `invd bulk export`). No command or flag changed.

22.5.1 also adopts the Data API 21.5.0 contract (help texts only): `invd ipos list` has one entry per IPO, also when the
company filed several SEC registrations for it, and an `ipo_id` handed out earlier keeps answering with the current one.

## Changes in 22.5.0

CLI 22.5.0 and plugin 0.71.0 follow Data MCP server 4.2.0: nineteen data tools (news, funds, dividends, IPOs, macro series
and Congress trades are back) and, on the public address, four alert tools. The plugin ships the `alert-setup` skill again,
so it has four skills. No command or flag changed.

## Changes in 22.4.0

CLI 22.4.0 and plugin 0.70.0 follow Data MCP server 4.1.0 and 4.1.1 (insider rows say what each transaction is: only
purchases and sales are market trades, gifts and tax withholding are no sales): thirteen read-only tools, with company profiles, statements,
XBRL facts, the screener, holders and insider trades beside earnings calls and SEC filings. The two skills stay; the CLI
skill and the data agent name the new tools. No command or flag changed.

## Changes in 22.3.1

Adopts the Data API 21.4.0 contract: a company that moved to a new SEC number stays one company, and `meta.history` names the
earlier entities. No command or flag changed.

## Changes in 22.3.0

CLI 22.3.0 and plugin 0.69.0 follow Data MCP server 4.0.0. No command or flag changed.

- The MCP server now serves seven read-only tools for earnings calls and SEC filings (`search_instruments`,
  `list_events`, `get_event`, `search_transcripts`, `list_filings`, `read_filing`, `search_filings`). Financial
  statements, metrics, screens, ownership, insiders, news, macro series and alerts are reached with `invd`.
- The plugin ships three skills instead of eleven: `analyze-earnings-call` and `analyze-filing` (copies of the server's
  skills) and `invinite-data-cli`. `alert-setup`, `compare-companies`, `earnings-preview`, `financial-research`,
  `invinite-financial-data`, `ownership-review`, `restatement-history` and `what-changed-since-last-report` are gone;
  `invd plugin install` and `uninstall` remove the copies earlier versions installed.

## Changes in 22.2.1

CLI 22.2.1 and plugin 0.68.0 update the plugin's skills to Data MCP server 3.9.0 (the insider and politician directories, insider
positions, the IPO calendar and dividend payments on their own tools) and the API's descriptions of a search that ran out of time.
No command or flag changed.

## Changes in 22.0.0

CLI 22.0.0 and plugin 0.67.0 adopt bulk metrics exports, all-plan bulk data access, and whole-universe Screen walking.

- **Bulk metrics exports and `--update <file>`**: `invd bulk export --dataset metrics` exports Screener metrics for the whole universe (or up to 50 companies) as CSV, gzipped CSV (`csv_gz`) or Parquet — today's values, `--as-of`, or `--from` / `--to`. All bulk operations are open to every plan (including Free trial, 5 exports/day): exports cost **1 credit per 1,000 values** (min 5; 0 for an empty update) and ready-made SEC files cost **1 credit per MB**. Signed links last **1 hour** and export files **24 hours** (re-issuing a link for a paid file is free). `--out` and `--save` imply `--wait`, polling starts at 2 s, and `--max-credits` caps the debit before downloading. Saving a latest metrics export writes a `<file>.invd.json` sidecar (v1, shared with the Python and TypeScript SDKs); `invd bulk export --update <file>` refreshes CSV and CSV.GZ files atomically in place.
- **Whole-universe `invd screen`**: omit both `--filter` and `"where"` with `--columns` (1–30 fields) to walk all operating companies. Unsorted latest whole-universe `--all` walks default to CIK order, `--consistency relaxed`, and `--limit 200`, confirm before cumulative spend exceeds 50 credits (pass `--yes` to accept), and print page count and actual credits to stderr.

## Changes in 21.7.0

CLI 21.7.0 and plugin 0.66.0 follow the raw XBRL facts and notes API additions (186 operations). Nothing breaks.

- New `xbrl` group (ONE company per call on `concepts`, `facts`, and `notes`):
  - `invd xbrl concepts AAPL -k numeric` lists a company's reported XBRL concepts (standard and custom extension tags, units, axes, and date bounds).
  - `invd xbrl facts AAPL -c us-gaap:Revenues -d year` reads as-filed XBRL facts over time with optional `--axis`, `--member`, `--dimensions`, `--as-of`, `--filing`, `--filing-date-gte`, and `--select`.
  - `invd xbrl notes AAPL -t debt -f 10-K` lists a company's XBRL footnote disclosures by topic, level, form, or search text.
  - `invd xbrl note <note_id>` reads one footnote in Markdown with its `source_url`.
  - `invd xbrl note-diff <note_id>` compares a footnote against its prior-period counterpart (or `--against <note_id>`); human tables print each change row (`op`, `numbers_only`, `before`, `after`), while `--json` keeps the full contract object.
- `invd catalog note-topics` lists the reviewed XBRL note topics and caveats.
- `invd filings facts` and `invd filings notes` gain `--axis`, `--member`, `--period-end-gte`, `--period-end-lte`, `--dimensions`, and `--is-custom` / `--no-is-custom`.

## Changes in 21.6.0

CLI 21.6.0 and plugin 0.65.0 follow Data API 20.8.0. Nothing breaks, and no command or flag changed.

- `invd screen` and `invd metrics matrix` take eleven technical fields at the latest close: the distance to the 50-day and 200-day average
  (`market_sma_50d_distance_pct`, `market_sma_200d_distance_pct`, `market_ema_50d_distance_pct`), the 50-day against the 200-day average
  (`market_sma_50d_vs_200d_pct`, above 0 = golden cross state), `market_rsi_14d`, `market_atr_14d_pct`, `market_beta_60d`, `market_beta_252d`,
  `market_relative_volume_20d`, `market_all_time_high` and `market_pct_below_all_time_high`.
- They have no history: `--as-of` is refused by name. A stock without enough stored price history has no value; about a third of all
  stocks have no all-time high. `invd catalog screen-fields --json` says for each field when it is null (`coverage_note`).
- Their new unit `number` (RSI, beta, relative volume) is a plain figure, not a percentage.

## Changes in 21.5.0

CLI 21.5.0 and plugin 0.64.0 follow Data API 20.7.0. Nothing breaks.

- `invd events transcript` prints a text to read on a terminal: each turn under its time and speaker, a long turn in paragraphs.
  In a pipe it prints the same JSON as before, and so do `--json`, `--jq` and `--fields`.
- The JSON says where the paragraphs of a long turn start (`turns[].paragraph_offsets`, counted in Unicode characters of `text`). The
  paragraphs are generated; the words are the speaker's and unchanged. A turn without the field is one paragraph.

## Changes in 21.4.0

CLI 21.4.0 and plugin 0.63.0 follow Data API 20.6.0. Nothing breaks.

- `invd events outline <event_id>` prints what a call covers: the topics of the prepared remarks and a short title for each
  question, with times. In a pipe it prints one tab-separated line per entry (`kind`, `time`, `seq`, `title`, `speaker`,
  `is_follow_up`). `--json` is the API's object, with the place of each topic in the transcript turns.
- The titles are AI-generated in our own wording, not quotes. A call without an outline answers `not_found` (exit code 3).
- `invd events qa` shows the title of each question in the column `question_title`.
- `invd dividends list` shows the currency each payment was declared in (`currency`, `null` = not known).

## Changes in 21.3.0

CLI 21.3.0 was not published; these changes ship in 21.4.0. They follow Data API 20.4.0. Nothing breaks.

- `invd alerts create` and `invd alerts update` take `--financials-stage`: `key_numbers` or `complete`. It picks when an
  `earnings_results` or `fundamental_metric` alert fires on a new 10-Q / 10-K: as soon as every value it reads is stored from the report (the default, also for alerts
  without the setting), or once everything is calculated, ratios and growth included. One message per report either way.
- `source.is_preliminary` on a statement row can now also mean a filed 10-Q / 10-K whose full calculation still runs. Its
  values say `source_kind` `xbrl`; those of an earnings release (8-K) say `press_release`.

## Changes in 21.2.0

CLI 21.2.0 and plugin 0.61.0 follow Data API 20.3.0. Nothing breaks.

- `invd events slides <event_id> --save deck.pdf` downloads the slide deck; the JSON states its size (`deck.bytes`).
- `invd filings get --expand documents --json` states the size of every document (`documents[].bytes`); `null` = unknown.
- `invd search investor-documents --company` takes ONE company; the help promised a list by mistake.
- The plugin's skills know what the MCP server learned up to 3.2.0: links to the transcript PDF, the slides and the recording of a
  call, screener conditions combined with and / or, and that past share prices are not served.

## Changes in 21.1.0

CLI 21.1.0 and plugin 0.60.0 follow Data API 20.2.0. Nothing breaks.

- `invd ipos financials` says why a pending offering has no statements yet: the filed original is not stored
  (`awaiting_source`), or its statements did not pass the checks (`statements_not_verified`).
- `invd search filings --item` takes 8-K item numbers such as `2.02`; the help said section ids by mistake. For a section of a
  10-K, search with `--form 10-K` and read the section with `invd documents sections`.
- The plugin's skills know what the MCP server learned in 3.1.0: market values for several companies, screener fields found
  by words, the headings of a filing section, and whole transcripts billed once.

## Changes in 21.0.0 (one output contract for scripts)

CLI 21.0.0 and plugin 0.59.0 make every command predictable for scripts and agents. Command names, the flags of the API's
parameters and the exit-code numbers are unchanged. **Breaking**, each with the line to change:

**1. A failure under `--json` is on stdout, as the one JSON object.** It was a JSON line on stderr after the message.
stderr now holds text for people only, in every format. `ok` is `false`; `error` holds the API's problem unchanged
plus `origin` (`api` or `cli`) and `exit_code`. A wrong flag, a missing key and a timeout answer the same way.

```bash
# before (20.x)
invd companies get NOPE --json 2>&1 >/dev/null | tail -n 1 | jq -r .code
# after (21.0)
invd companies get NOPE --json | jq -r 'if .ok == false then .error.code else .ticker end'
```

**2. `--json` is one line.** It was indented.

```bash
# before
invd companies get AAPL --json
# after, to read it yourself
invd companies get AAPL --json | jq .
```

**3. `--json --all` is one object with every row in `data`.** It silently became one row per line.

```bash
# before
invd filings AAPL --all --json accession | jq -r '.accession'
# after: one object
invd filings AAPL --all --json accession | jq -r '.data[].accession'
# after: a stream, with a last record that says whether it is complete
invd filings AAPL --all --jsonl accession | jq -r 'select(.type == "row") | .data.accession'
```

`--all` without a format and `--output jsonl` still print the raw rows, one per line.

**4. Two different formats are refused** (exit 2), such as `--json` with `--output jsonl` or `--plain`.

```bash
# before
invd filings AAPL --json accession --output jsonl
# after
invd filings AAPL --fields accession --output jsonl
```

**5. `--yes` no longer confirms a delete, and a secret rotation or a test delivery now asks too.** Only a person at a terminal can
answer, also through `invd api`; in a pipe, in CI and with `--no-input` these commands exit 2 and send nothing. `--yes`
still accepts the cost of an `--all` walk. `alerts batch` asks when an item has `op: "delete"`. A program that has to do this on its own calls the REST operation or an SDK.

```bash
# before
invd webhooks delete <whk-id> --yes
invd webhooks rotate-secret <whk-id> --json
invd api DELETE /v1/alerts/<id> --yes
# after: run it in a terminal and answer the question
invd webhooks delete <whk-id>
```

**6. `--all` stops after 1,000 pages** as a partial result (exit 7 with the cursor). Every page is billed.

```bash
# before
invd filings --all > filings.jsonl
# after, for a longer list
invd filings --all --max-pages 5000 > filings.jsonl
```

**7. Wrong values are refused before a request.** A number out of range, an impossible day, and `--as-of` together with
`--filing` were sent and refused by the API. The exit code stays 2; the error has `origin: "cli"` and no request id.

```bash
# before: the API answered "limit: must be <= 200" with a request id
invd filings AAPL --limit 500
# after
invd filings AAPL --limit 200
```

**8. A request ends after 60 s** (`timeout_seconds`, 1 to 600), and a download after 60 s without a byte. Both waited without
limit. A write without an answer reports `outcome_unknown` and is never sent again by itself.

```bash
# before
invd holders AAPL --source 13f --json
# after, on a slow connection
INVD_TIMEOUT_SECONDS=300 invd holders AAPL --source 13f --json
```

**9. A command group without its subcommand exits 2;** it was 1. A proxy's error page gets the exit code of its status (400 → 2,
403 → 4); it was 1.

```bash
# before
invd auth || test $? -eq 1
# after
invd auth || test $? -eq 2
```

**10. `invd api -F` keeps identifiers.** `-F symbol=0000320193` was sent as `320193`.

```bash
# before: the leading zeros had to be protected with -f
invd api /v1/filings -f symbol=0000320193
# after: -F sends them too
invd api /v1/filings -F symbol=0000320193
```

**11. A batch with refused items fails.** `alerts batch` and `alert-users batch` exited 0 whatever the results said. They now
exit 7 when some items were refused and 1 when all were, and print one line per item with its error.

```bash
# before
invd alerts batch --body-file alerts.json --json | jq '[.results[] | select(.ok | not)] | length'
# after: the exit code says it; the refused items are still in the answer
invd alerts batch --body-file alerts.json --json > answer.json || jq '.results[]? | select(.ok | not)' answer.json
```

New: `--jsonl` on every list, on `alert-events tail` and on `api --paginate`; `--json`, `--jsonl` and `--max-pages` on `invd api`;
one-letter typos name the value meant; a wrong `--jq` is refused before the billed request. Fixed: a proxy's or sign-in page
answered with 200 counted as data; `invd api --input <file> --no-input` dropped the body; output above 64 KB into a pipe was cut when a command failed; a cut `--all` table lost
the rows it had already paid for; colour codes in a redirected stderr; a crash after `| head` closed the pipe.

## Changes in 20.0.1 (mixed-period screening)

CLI 20.0.1 and plugin 0.58.1 add per-use period pins to `invd screen` and `invd metrics matrix` (`field@annual`,
`field@quarterly`, `field@ttm`; see "Period pins" below), print one period-end column per basis, keep exact values in
`--plain` with the flags in a `value_flags` column, and adopt Data API SDK 20.0.1. Unpinned commands are unchanged.

## Changes in 20.0.0 (canonical formula proof, quality, offering and foreign statements)

CLI 20.0.0 and plugin 0.58.0 adopt the breaking Data API 20.0.0 contract (`2026-12-21`).

- **Canonical quality and proof**: Every numeric financial value carries `quality` (`reported`, `calculated`,
  `estimated` or `null`), `unit_kind`, `unit` and `currency`.
  Detailed statements and `invd metrics explain` return the canonical `formula` (`expression`, `operands`, `method`,
  `result`, `rounding`, `uncertainty`) and `source_cell` coordinates. Legacy `derived`, `formula_str` and
  `formula.members` are removed and rejected by `--json <fields>` / `--fields`.
- **`--reported-only` on all six `invd financials` variants**: Standardized and as-reported (`summary`, `detailed`,
  `presentation`) all accept `--reported-only` (keeping only `quality === "reported"` plus structural ancestors).
  `--display-sign` remains `--basis as-reported` only.
- **Historical fact explanation and schema-stable CSV**: `invd metrics explain` adds `--as-of`, `--filing`,
  `--max-depth` and `--max-members`. Paginated `--all --output csv` fixes headers from the operation schema on
  financial and metric lists so late page-2 fields (`reason_codes`, `unavailable`, `calculations`) are never dropped.
  Terminal `invd metrics cagr` tables print `quality` and `reason_codes` and prefix estimated numeric CAGRs with `≈`.
- **Pre-IPO offerings and foreign issuers (20-F / 6-K)**: `invd ipos financials` adds `--basis standardized|as_reported`,
  `--as-of`, `--reported-only` and `--with-formula` for S-1/F-1 registration statements (isolated from `invd screen`).
  Foreign issuers retain their original reporting currency (such as EUR) across 20-F annual and qualified 6-K interim
  filings.

```bash
invd financials AAPL -s income-statement --reported-only --json
invd financials ASML -p annual --view detailed --json
invd filings ASML --form 20-F --limit 1 --json
invd financials SPOT -p quarterly --view detailed --json
invd filings SPOT --form 6-K --limit 5 --json
invd metrics explain "0000320193|is_eps_basic|quarterly|2026|4" --as-of 2026-11-01 --json
invd ipos financials r-0002137779-333-299912 --statement income --basis standardized --reported-only --with-formula --json
```

## Grouped Screen filters (`where`)

`invd screen` (and `invd screen list`) keeps repeatable `--filter field:operator[:value]` for flat AND screening. For
grouped AND/OR logic (`where`: nested `and` / `or` groups over field predicates, up to 3 group levels and 20 predicates
total), pass JSON via `--body <json>`, `--body-file <path>`, or stdin (`--body-file -`).

Shared flags such as `--basis`, `--columns`, and `--sort` merge into a JSON body. Never combine `"filters"` (or
`--filter`) with `"where"` — `invd` refuses both forms locally with exit 2 before sending a request. Use `--json` to
fetch one page (including `next_cursor`), `--cursor <token>` with the same body to resume, `--all` to walk every page
with the same body, and `--dry-run` to preview the request without sending it.

```bash
invd screen --body '{"where":{"and":[{"field":"is_total_revenue","op":"gt","value":100000000},{"or":[{"field":"ratio_net_margin_pct","op":"gt","value":20},{"field":"growth_total_revenue:yoy","op":"gt","value":10}]}]}}' --basis ttm --json
invd screen --body-file screen.json --basis ttm --dry-run
invd screen --body-file screen.json --basis ttm --json
invd screen --body-file screen.json --basis ttm --cursor <next_cursor> --json
invd screen --body-file - --all
```

### Period pins (`field@basis`)

A financial metric in `--filter`, `--columns` or `--sort` (and in `invd metrics matrix --metrics`) can name its own
period with `@annual`, `@quarterly` or `@ttm`; a metric without a pin uses `--basis` (default `ttm`). `cik` and company
fields such as `sector` take no pin. A mixed answer has one period-end column per basis. On a terminal, quality flags
stand beside the value; `--plain` keeps the exact numbers and lists the flags in a last `value_flags` column
(`selector=flag,flag;selector2=flag`).

```bash
invd screen --filter is_total_revenue@annual:gt:10000000000 --filter growth_total_revenue:yoy@quarterly:gt:20 --filter ratio_net_margin_pct:gt:15 --columns is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue --sort -is_total_revenue@annual --basis ttm
invd metrics matrix AAPL MSFT --metrics is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue --basis ttm
```

## Changes in 19.7.0 (politician trades, insider profiles and portfolios)

CLI 19.7.0 adopts the additive Data API 19.7.0 contract. New group `invd politicians` (`list`, `get`, `trades`,
`portfolio`, `performance`: the STOCK Act disclosures of members of the House and Senate, their estimated portfolios
and performance) and new `invd insider-trades` actions `insiders`, `insider`, `portfolio`, `changes` and `performance`
(find an insider by name, the exact valued portfolio at any `--as-of` date, before / after changes, a time-weighted
index). A person is an id (bioguide id, reporting-owner CIK) or a name (`nancy-pelosi`, `steven-jobs`; case, spaces,
`-` and `_` do not matter); a name that fits several people exits 2 and lists the candidates. `invd insider-trades list`
without a company or `--owner` is the newest-trades feed; every trade row carries `returns_after` (`--json`).
`politicians list` / `insider-trades insiders` take `--sort -excess_m3_filed --min-trades 5`. Politician portfolios are
estimates from filed ranges and say so on stderr. `invd alerts create --type politician_trade` is the new alert type.

## Changes in 19.4.0 (price alert defaults)

CLI 19.4.0 adopts the additive Data API 19.4.0 contract. A `price` or `price_move` alert in `every_time` mode that
leaves out `cooldown_seconds` and `rearm` now fires at most once a minute and arms again only after the price moved
back through its level by 0.1 %. Send `--cooldown-seconds 0` for no cooldown and `--rearm auto` to re-arm exactly at
the level. No command, flag or column changed; `invd alerts create --help` describes the defaults.

## Changes in 19.1.0 (one quarter of segments)

CLI 19.1.0 adopts the additive Data API 19.1.0 contract. `invd segments list` and `invd segments list-detailed` take
`--fiscal-quarter 1-4`: the rows of one quarter of ONE fiscal year. Send `--fiscal-year-gte` and `--fiscal-year-lte`
with the same year and `-p quarterly`, `ytd` or `ttm`; without a single year, or with `-p annual`, the API answers
400 `invalid_parameter` (exit 2). No other command, flag or column changed. Plugin 0.52.0 vendors the matching
`invinite-financial-data` skill (the quarter filter on `get_metrics kind=segments`, the as-reported `currency`).

```bash
invd segments list AAPL -p quarterly --fiscal-year-gte 2026 --fiscal-year-lte 2026 --fiscal-quarter 4 --segment-id seg_revenue_product --json
```

## Changes in 19.0.0 (5 % holders, market-wide ownership reads, identifier lookup)

CLI 19.0.0 adopts the Data API 19.0.0 contract. Breaking: a `holders` row is one of two kinds, told apart by `source`.

- `invd holders <symbol> --source 13dg`: the holders of 5 % or more of a stock or a closed-end fund by their current
  Schedule 13D / 13G filing, largest `percent_of_class` first, one row per filing (a group of reporting persons is one
  row; `group_size` counts them). Its table shows `schedule`, `percent_of_class`, `shares`, `group_size`, the event date
  (`as_of`) and the filing date; `details` is the path of the filings on `invd ownership beneficial`. The overview
  (`invd holders <symbol>`) ends with this section and adds a `percent_of_class` column. A 13dg row has no
  `value_usd`, `weight_pct` or `security`; never add it to a 13F, N-PORT or issuer-file position.
- 13F rows (`holders --source 13f`, `filers holdings`, `filers holding-changes`, `holders changes`, `filings holdings`)
  carry `accepted_at` (when EDGAR accepted the filing) and `acceptance_precision` (`filing_date_only` when only the
  filing date is known).
- `invd ownership beneficial` and `invd ownership sale-notices` without a company, `--filer` or `--owner` list the whole
  market's filings of a filed window of at most 7 days (`--filed-at-gte` / `--filed-at-lte`, default the last 7 days).
  Beneficial-ownership rows name their predecessor's source in `supersedes_note` and their successor in `superseded_by`;
  a sale notice names how its predecessor is known in `replaces_note` and lists the seller's matching Form 4 sales in
  `executed_trades` (a match by issuer, seller and a 90-day window, `executed_trades_match`, not a filed link).
  `meta.coverage.state` is computed from the loaded filings: while it is `partial` the stderr note names the first
  filing date from which every filing is served (`Complete from:`, `meta.coverage_start`).
- `invd instruments list --cusip 543518104` / `--isin US5435181046`: look a security up by its identifier (one of the
  two; a malformed value or a wrong check digit is a usage error from the API).
- `invd search filings ... --exhibit-type EX-21.1`: search only exhibit documents of those types (a comma list).
- Plugin 0.51.0 vendors the Data API 19.0.0 skills (`ownership-review` reads the 13dg holders first, the ownership
  guide covers the market-wide reads, `executed_trades` and the computed coverage).

## Changes in 18.6.0 (statement calculation)

`invd financials AAPL --view detailed --json` and `--view presentation` carry `calculation` on a line that is the sum of
other lines: `[{concept, weight}]` from the filer's own calculation linkbase on the as-reported basis,
`[{metric_id, weight}]` from the catalog on the standardized basis. As reported, `value = Σ weight × term value` up to
rounding (weights follow `--display-sign`); a standardized total the filer reported can differ from its catalog terms. A term can name a line the answer leaves out (`--metrics`, `--reported-only`). No command or flag
changed; the table and CSV views keep their columns.

## Changes in 18.5.0 (foreign issuers' registration statements)

`invd ipos financials <ipo-id>` also serves the structured statements of F-1 and F-1/A registration statements, the
prospectuses of foreign private issuers, as filed: IFRS or US GAAP, in the reporting currency the statements state
(`currency` is an ISO 4217 code such as CNY, EUR or CHF, never a convenience translation into US dollars; a bare `$`
is never read as USD). `source.form` names the form of each period. `invd ipos list --json ipo_id,has_financials`
now marks those offerings too.

## Changes in 18.4.0 (debt maturity schedules)

`invd financials debt-schedules AAPL` lists the debt maturity tables one company printed in its 10-K and 10-Q filings,
newest report first (1 credit per page). The table prints one line per printed bucket: report date, form, status,
the table's scope, row, bucket label (`2027`, `2028-2029`, `Thereafter`), the exact amount (already multiplied by the
printed scale) and its currency. A printed dash reads `printed dash`, never a zero; the filer's own subtotal rows read
`(subtotal)`; a filing without a table keeps one `no_disclosure` line, and an unread `--accession` names its reason on
stderr. `--json` keeps the whole answer with each filing's accession, source URL and XBRL concepts.
It takes ONE company; `-p annual|quarterly`, `--period-end-gte` / `--period-end-lte` (at most 3,660 days) or
`--accession` narrow it (flags go after `debt-schedules`). `invd financials AAPL` and its flags are unchanged: `debt-schedules` is a subcommand beside the
statement selector. `invd catalog screen-fields` adds the six debt maturity fields (`debt_maturing_within_1y` / `3y` /
`5y` and their `_pct` shares) for `invd screen list`.

## Changes in 18.3.0 (dividend summary and sourced screen fields)

`invd dividends summary AAPL` prints one listing's trailing dividends per share, yields, confirmed dividend years and
ex-dates (1 credit). A null value is unproven and a zero is verified; a listing without a prepared summary
answers `not_covered` (exit 3). `invd catalog screen-fields` adds the valuation and dividend fields with their time
basis, scale and coverage note; they filter on `--basis ttm`. A `screen list` or `metrics matrix` cursor expires
when the screened rows change (`cursor_mismatch`): start again without the cursor.

## Changes in 18.2.0 (open alerts, streaming and media delivery)

CLI 18.2.0 and plugin 0.46.0 use the Data API 18.2.0 contract. No command or flag changed.

- Alerts and webhooks work on every paid plan, with [daily limits](#delivery-limits). The filing pilot is gone:
  `meta.quota` of `invd alerts list --json` no longer has `create_mode`, `macro_alerts` or `market_wide_filing`, and
  gains `delivery_attempts_per_day_limit`.
- The WebSocket `WS /v1/stream` is open to Pro and Enterprise.
- Audio, slides and documents, the SEC mirror, live audio and Bulk downloads are served within daily per-account
  budgets.

## Changes in 18.1.0 (point-in-time metrics)

CLI 18.1.0 and plugin 0.45.0 add historical reads: `--as-of` and `--filing` on the metrics and segment commands,
`--as-of` on `screen` and `metrics matrix` ([Metrics and segments](#metrics-and-segments)). One command is new:
`invd ipos financials`, the statements an upcoming or recent IPO filed with its registration.

## Changes in 18.0.0 (pricing and 13F comparisons)

CLI 18.0.0 uses the public contract from Data API release 263. All subscriptions, the Free trial and existing prepaid accounts share ordinary reads and searches, with different credit allowances and rate limits. Free gets 100 credits once and has no access to Alerts,
Webhooks or WebSocket. Bulk remains Enterprise-only. Plan eligibility does not override delivery holds.
The four full-text searches have a base cost of 2 credits per request and share a 60/minute limit per account.

For 13F changes, opt in with `--comparison previous_available` to compare against the previous available report;
without the flag the default comparison is unchanged. Continue with the same filters and cursor. If the API requires
restarting, discard the partial walk and start without the cursor.

## Historical pricing (17.x)

The 17.x pricing and trial rules have been superseded. See [Delivery limits](#delivery-limits) and the current
access rules above that table. A search refusal (`rate_limited` or retryable `unavailable`) charges no credits;
wait for `Retry-After` before retrying. The CLI's `--all` pagination respects its retry budget.

## Plugin 0.22.0: skills from the Data API

Plugin 0.22.0 (published with the next CLI patch, 11.4.1; no command changed) ships the ten Agent Skills the Data
API's MCP server serves — the data guide `invinite-financial-data` and nine workflows (`financial-research`,
`analyze-earnings-call`, `compare-companies`, `analyze-filing`, `ownership-review`, `alert-setup`, `earnings-preview`,
`what-changed-since-last-report`, `restatement-history`) — plus the CLI-only skill `invinite-data-cli`. The six
`commands/*.md` (`/financial-research`, `/analyze-earnings-call`, …) are gone: the workflows are skills now, and
`invd plugin install` removes the files earlier versions wrote. See [The plugin](#the-plugin).

## Changes in 19.5.0 (Data API 19.5: typed Screen fields)

`invd screen --filter` knows the API's typed fields from the generated manifest (`x-cli-screen-identity`), never from a
list in the CLI: text (`sector`, `industry`, `exchange`, `sic`, `country_code`, `state`, `city`, `category`,
`fiscal_year_end`), boolean (`is_spac`) and date (`list_date`, `short_interest_as_of`) fields. Every other key is a
catalog metric and must be a finite number, so a new catalog key needs no CLI release. Each typed field lists its own
operators (`invd catalog screen-fields` shows them, with `label`, `default_basis` and `value_type`); the CLI refuses
any other operator locally (exit 2).

```bash
invd screen --filter country_code:in:US,CA --filter is_spac:eq:false          # text list, boolean
invd screen --filter list_date:gte:2020-01-01 --filter sic:between:3570,3579   # ISO date, SIC range (whole numbers)
invd screen --filter closing_price_to_earnings_ratio:lte:15 --basis ttm         # numeric catalog key
invd screen --filter market_rsi_14d:lt:30 --columns market_rsi_14d,market_sma_200d_distance_pct --sort market_rsi_14d   # technical fields at the latest close
```

Booleans are `true` / `false`, dates `YYYY-MM-DD`, `between` takes two ordered inclusive bounds, `not_null` / `is_null`
take no value. Rows may carry `value_flags` (`class_a`: EPS as reported for one share class; `provisional_close`: a
latest close that is final after 6 sessions); JSON output passes them through.

## Changes in 15.2.0 (Data API 15.2: the Screener)

CLI 15.2.0 and plugin 0.38.0 adopt Data API 15.2.0 (154 operations, additive). Three commands are new:

- `invd screen` (5 credits a page): screens operating companies by their latest prepared values. Repeat
  `--filter field:operator[:value]` (1 to 20); the operator follows the complete field, suffix included
  (`growth_total_revenue:yoy:gt:10`, `cagr_total_revenue:5y:between:0,20`). `in` / `not_in` take a comma list,
  `between` two inclusive bounds, `is_null` / `not_null` no value; text fields take text
  (`sic:in:0100,3571`; typed fields since 19.5.0, see below). A malformed filter exits 2 before any request. `--basis`, `--columns`, `--sort`,
  `--include-delisted` and `--max-period-age-months` complete the body; `--body` / `--body-file` take the whole JSON
  body (needed for a value holding `:` or `,`). `--all` resends the same body with each `next_cursor` in the query.
- `invd metrics matrix <company…> --metrics a,b` (1 credit a page): the same latest values for named companies.
- `invd catalog screen-fields` (every plan): every screen field with its operators, bases and unit.

Screen and Matrix report growth in percentage points (10 = 10 %); `invd metrics growth` keeps fractions (0.10).

```bash
invd catalog screen-fields --all --json key,kind,unit,operators,supported_bases
invd screen --filter sector:in:Technology --filter ratio_gross_margin_pct:gte:40 --basis ttm --all
invd screen --filter growth_total_revenue:yoy:between:10,25 --basis quarterly --sort=-growth_total_revenue:yoy
invd metrics matrix AAPL MSFT --metrics is_total_revenue,growth_total_revenue:yoy,cagr_total_revenue:5y --basis annual
```

## Changes in 13.2.0 (Data API 13.2)

CLI 13.2.0 and plugin 0.30.0 add `--segment-id` and `--follow-links` to both segment commands. The segment
catalog gains business operating income, D&A, assets, goodwill and capex. Segment rows include their reported
currency. Detailed rows include member roles, reconciliation and the evidence behind member links.

```bash
invd segments list AMZN -p annual --segment-id seg_operating_income_business_segment --json
invd segments list-detailed AMZN -p annual --follow-links --json
```

Derived 10-K, 10-Q and 8-K documents have item outlines. A newly seen version can report `pending` while the
outline is prepared. A known document with no available item outline returns an empty list and a coverage note.
This update also includes Data API 13.1's IPO correction. The `sources.listing.security_type` field may be `null`
when the listing calendar has no security type.

## Financials filing inventory (CLI 14.1 / plugin 0.34)

List stored Financials renderings, including superseded history, then send a chosen accession unchanged to the
statement command. Inventory scope is company, basis, statement and period; date/year filters and the selected
filing do not narrow it. Source accessions on individual values may differ from the rendering accession.

```sh
invd filings financials AAPL --basis as_reported --statement income-statement --period quarterly --all
invd financials AAPL --basis as-reported --statement income-statement --period quarterly --filing <accession> --json
invd financials AAPL --basis as-reported --statement income-statement --period quarterly --as-of 2026-01-31 --json
```

The first read lists actual stored renderings only; general SEC filing membership is insufficient. Follow all pages
and retain partial/pending coverage. A chosen rendering includes comparison periods and applicable derived values
(`--reported-only` controls derived figures). Optional value filters can yield an empty display. As-of instead
selects the latest rendering of each period known by that New York day, potentially across several filings.

The immutable API source is `data-sdk-v14.1.0` at `de71897beca655a42796c5b218917372a0e21aa5`,
spec SHA-256 `11b644bdedbc2e631bded5fc886d151897f2fa976ab682d0d86cf1f45e3b7bd2`.

## Upgrade to CLI 14.0 / plugin 0.33

CLI 14.0.0 was published on 29 November 2026. The verified release tag
[`v14.0.0`](https://github.com/outraday-org/invinite-data-cli/tree/v14.0.0) points to
`9028052f55a625b175bbbb37775e70b7823406c4`; plugin 0.33.0's immutable download uses
`f3079f1a1bee54e8aabbf00335991bd148235f86`.

This release adopts the published Data API 14.0 bundle at `data-sdk-v14.0.0`
(`d7a905bc1b75ba1c10d5be4f32d2f578fd16284c`, spec SHA-256
`bde768dd31859518331f9ad498bd422d060ddee07b4fe579284f7e357e484cc2`).
Guidance no longer takes `--review`. Local field selectors reject removed review, capture, correction,
acquisition and trust diagnostics, including `deck.trust_tier` and document quality diagnostics.
`quality.printed_labels_trusted` remains selectable. Commands whose `--fields` is an API parameter continue
to delegate that parameter's validation to the server.

Source citations, XBRL checks, reconciliation and public event availability
remain available. For example:

```bash
invd guidance NVDA --json metric,sources
invd documents get 0000320193-26-000026 --name aapl-20250927.htm --json quality.printed_labels_trusted,source
```

Expanded CAGR terminal tables continue to show one calculation per row. JSON and explicit field selections keep
the API response shape and its source fields.

## Events and ownership alerts (Data API 13.4)

Data API 13.4.0 and both SDKs are published from `e5c69dcfb50c9a1958225faf3f4ad4b0983877a3`
(`data-sdk-v13.4.0`; API Fly v213, evaluator v34). CLI 13.4.0 / plugin 0.32.0 adopt that released contract. The API bundle is copied byte for byte from that release, with spec SHA-256
`399a6e2a41b65303c2a7b2ce496b83afb3c59dab4ffb3e1d602d08516d577055`.

The typed catalog has 23 alert types. Five new rules match filed rows rather than merely announcing a filing:
`insider_trade`, `holder_change`, `ipo_stage`, `beneficial_ownership` and `insider_sale_notice`.
IPO stages need LITE; insider transactions, beneficial ownership and sale notices need STANDARD; holder changes
need PRO. A Form 144 is a proposed sale, not an executed insider transaction. A filing rule with
`form_categories=insider_trade` reports arrival; an insider_trade rule matches a transaction's side, role and value.

```bash
invd alerts create --type insider_trade --symbols AAPL --sides buy --roles officer --min-value-usd 10000 --dry-run
invd alerts create --type holder_change --symbols AAPL --kinds increased,sold_out --min-change-pct 10 --dry-run
invd alerts create --type ipo_stage --stages registered,priced --dry-run
invd alerts create --type beneficial_ownership --symbols AAPL --schedule 13D --min-percent-of-class 5 --crossing up --dry-run
invd alerts create --type insider_sale_notice --symbols AAPL --min-market-value-usd 100000 --relationships Officer --dry-run
```

`--dry-run` previews the request offline. Remove it only after choosing delivery webhooks and checking the
account's plan and coverage. IPO rules may omit subjects for the whole market; holder changes require at least
one symbol or CIK. Leave `--is-spac` unset for either class. Insider derivatives default off; beneficial-ownership amendments default on.
Missing prices/percentages do not meet numeric thresholds, and ownership crossing requires a percent threshold
and a known matched prior person. Test a created rule with `invd alerts test <alert-id>`.

## Changes in 13.0.0 (Data API 13.0)

CLI 13.0.0 and plugin 0.29.0 adopt typed alerts from the released Data API 13.0 contract.
`invd alerts create --help` lists all 18 types; `invd alerts create --help --type fundamental_metric` shows that type's
Condition, Trigger and Delivery flags with its schema example. Flags from another type are refused before a write.
Structured inputs use JSON (`--rules`, `--template`, `--nodes`, `--metadata`, `--active-window`).
`--condition-mode` and `--trigger-mode` keep distinct meanings across every type.

```bash
invd alerts create --type price_move --symbol AAPL --pct 5 --direction up --baseline prior_close
invd alerts create --type halt
invd alerts update alt_01JD2Q4X7Y8Z9A0B1C2D3E4F5G --type news --symbols AAPL
invd catalog alert-types
invd catalog news-kinds
invd catalog halt-reasons
invd catalog dividend-types
```

For condition flags, `alerts update` infers a missing `--type` by reading the alert first (one extra request).
Settings-only updates need no lookup and omit `type`. An inferred condition update under `--dry-run` asks for an
explicit `--type` so the preview stays offline. Inline `--body`, `--body-file` and stdin (`--body-file -`) retain
server validation; flags override their matching fields and validate against the effective type after merging.
`alert-events tail --type` follows the six feed types from the contract, including `alert_user.fire_cap_reached`.
`alert-events get` displays a fired event's `alert_type` and reason details; JSON selectors keep their existing syntax.

## Changes in 12.4.0 (Data API 12.4)

CLI 12.4.0 and plugin 0.28.0 support market-wide news and transcript search by company list. Run `invd news list` for every company’s latest news in a seven-day New York window.

Search one company, a comma list of up to 50, or omit `--company` to search every company. News search defaults to 365 days and allows up to 731. Transcript search without a company or event defaults to 365 days. Both return one page of up to eight hits. For common keywords, news ranks the newest 5,000 matching passages. Transcript search ranks the newest 1,000 when searching every company or more than ten companies without an event. Narrow the search for more specific hits. A disabled search returns 503 until it is enabled. For a temporary search failure, retry once after the `Retry-After` delay.

## Changes in 12.3.0 (Data API 12.3)

CLI 12.3.0 and plugin 0.27.0 adopt Data API 12.3 (additive, no command removed or renamed):

- `invd filings list` without a symbol lists the newest filings of every SEC filer, newest first: the last 7 days by
  default; `--filed-at-gte` / `--filed-at-lte` move the window, which spans at most 7 days (a longer one is refused).
  The table gains a `filer.name` column, and `symbol` is null for a filer without an instrument (a pre-IPO issuer, a
  13F manager, a Form 4 owner).
- `invd filings list <symbol>` and `invd search filings --symbol` also take any SEC filer's CIK and the proposed ticker
  of an open IPO registration (these answered "not covered" before); the answer's `meta.resolved` says how each value
  was read.
- `invd ipos list --stage dormant`: calendar announcements over a year old that are still announced or postponed and
  have neither a registration nor a listing.

## Changes in 12.2.0 (Data API 12.2)

CLI 12.2.0 and plugin 0.26.0 adopt Data API 12.2 (additive, no command removed or renamed): the new group `bulk`
(Enterprise, 0 credits, daily download and export limits per account) saves the SEC data sets as files.

- `invd bulk files`: the downloadable files — the SEC's own release files as archived (`--kind raw`) and parsed
  period files of 13F, Forms 3/4/5, Form D and N-PORT (`--kind parsed`, `--format csv_gz|parquet`); `--dataset`,
  `--released-at-gte` / `--released-at-lte`, `--include-superseded`.
- `invd bulk download <file_id> --out <dir>` (or `--save <file>`): saves the file under its own name, size and SHA-256
  verified (`--force` replaces an existing file). The download URL is valid for 15 minutes: the printed answer shows
  `<hidden: valid until …>` in its place, `--print-url` prints it and downloads nothing, and a URL that expired before
  the download started is asked for once more (that counts as a second download).
- `invd bulk export --dataset f13 --company AAPL,MSFT --date-field period_of_report --from 2025-01-01 --to 2026-09-30
  --wait --out .`: a company export (one parsed data set filtered by companies and / or `--filer` CIKs over a date
  range). `--wait` checks the job every 10 s (backing off to 60 s) until it is ready, failed or expired, then downloads
  it with `--out` / `--save`; Ctrl-C stops waiting (the job keeps running) and prints how to resume. A job that ends
  `failed` exits 1, one that ends `expired` exits 3 (check invd's own `$?`, not a pipe's).
- `invd bulk exports`, `invd bulk export-status <export_id>`, `invd bulk export-download <export_id> --out <dir>`. An
  export's stderr note says why its range was cut (`before_postgres_window`: the earlier data is only in the raw files;
  `capped_window`) and, for N-PORT, that an export covers listed funds whole and unlisted funds as holders only (the
  N-PORT bulk files hold every fund).
- `--out <dir>` is offered by every download whose answer states a `filename` (today the two bulk downloads); the
  transcript, audio, news and investor-document downloads keep `--save <file>`.

## Changes in 12.1.0 (Data API 12.1)

CLI 12.1.0 and plugin 0.25.0 adopt Data API 12.1 (additive, no command removed or renamed):

- `invd guidance non-gaap <company>`: the adjusted (non-GAAP) figures a company's results releases print, such as
  adjusted EPS, adjusted EBITDA or free cash flow, each with the GAAP figure it starts from (`gaap`), the adjustment
  lines and `reconciled` (`false` = the lines do not add up; the figure is shown as printed). `--event` / `-e` reads one
  release instead of a company, `--metric` / `-m eps_adjusted_diluted`, `--period-kind`, `--period-end-gte` ….
- `invd guidance kpi-series <company>`: operating KPIs as series, one value per KPI, period and segment
  (`--kpi` / `-k load_factor`, `--segment consolidated` for the company-wide values), from the release tables first,
  then the release text, then the call (`origin`), with `xbrl_check` against the 10-Q / 10-K.
- `invd catalog kpis` (every plan): the KPI keys of each sector catalog (`--sector airlines`).
- `invd guidance list` shows guidance without a number with its `statement_text` and `qualifier`; `--qualitative`
  lists only those (`--no-qualitative` only the numeric items).
- `invd funds list` shows an `is_active` column (`false` for a delisted fund; tells rows apart under
  `--is-active all|false`).
- The vendored `analyze-earnings-call` skill and the `invinite-financial-data` earnings guide name the new commands'
  routes.

## Changes in 12.0.0 (Data API 12.0)

CLI 12.0.0 and plugin 0.24.0 adopt Data API 12.0 (BREAKING):

- `invd instruments list` and `invd funds list` take `--is-active <true|false|all>`: `true` (the API's default) =
  listed today, `false` = delisted, `all` = both. Without the flag the lists now show listed-today symbols only (the
  `--q` search included). `--no-is-active` is gone: use `--is-active false`.
- `invd companies get` no longer has `is_delisted` (the companies list holds listed companies only).
- `invd people list` leaves conference-call operators out; `--include-operators` lists them (`--role operator` lists
  them anyway).

## Changes in 11.5.0 (Data API 11.5)

CLI 11.5.0 and plugin 0.23.0 adopt Data API 11.5 (additive, no command removed or renamed):

- `invd ownership beneficial <company>`: Schedule 13D (activist) and 13G (passive) filings of holders above
  5 % of a class, one row per filing with its reporting persons. `--filer` / `-f <cik>` reads one reporting person
  across companies, `--type activist|passive`, and `--no-current` lists the
  whole amendment chain instead of the latest filing per holder and class.
- `invd ownership sale-notices <company>`: Form 144 notices of a planned insider sale (a proposed sale, not
  an executed one; the executed trade is a Form 4 in `invd insider-trades`). `--owner` / `-o <cik>` reads one seller;
  a replaced notice names its amendment in `replaced_by`.
- The vendored `ownership-review` skill and the `invinite-financial-data` ownership guide cover both.

## Changes in 11.4.0 (Data API 11.2)

CLI 11.4.0 and plugin 0.21.0 adopt Data API 11.2 (additive, no command removed or renamed):

- `invd insider-trades holdings`: Form 3/4/5 holdings of a company, or of one insider with `--owner` / `-o`.
- `invd insider-trades list --owner <cik>`: the company is now optional; one of the company / `--owner` is required
  (the API answers 400 without either). Use the `owner_cik` of a trade row to follow one insider across issuers.
- `invd metrics vintages <company> -c <concept> -e <period_end>`: every value filed for one fact, by filing.
- `invd catalog exchanges` and `invd catalog sectors` (every plan): the exchanges and sectors with their counts.
- `invd financials --metrics <list>`: keep only the listed metric ids (standardized) or XBRL concepts (as-reported)
  inside `facts`, on all six statement operations.
- The turnover ratios (asset, inventory, receivables) are in the `efficiency` category of `metrics ratios`.
- New fields: `source.is_preliminary` on statement rows, `former_tickers` (`--expand`) on a company or filer.

## US macro data

CLI 11.3.0 and plugin 0.20.0 adopt the Data API's Macro group. The catalog, histories and snapshots are available on all plans, including the Free trial and existing prepaid accounts. Each successful read costs one credit.

```sh
invd macro --help
invd macro series --family labor --all --json
invd macro inflation --series cpi_all_sa --reference-date-gte 2025-01-01 --json
invd macro gdp-snapshot --json
invd macro labor --series payrolls_sa --limit 1 --json
invd macro labor --series initial_claims_sa --limit 1 --json
invd macro yield-curve --date-gte 2025-02-14 --date-lte 2025-02-14 --json
invd macro yield-curve-snapshot --json
```

Use `--cursor` with the same filters to continue a page. GDP and labor snapshots retain each series' own period. Treasury responses keep all fourteen maturities, including null yields. For push subscribe to the macro channel on `WS /v1/stream`; after reconnecting use the macro snapshot commands above to recover current data. The CLI and hosted MCP expose request/response operations.


## Installation

```bash
npm install -g @invinite-org/invinite-data-cli
```

Update with `npm update -g @invinite-org/invinite-data-cli`. Requires Node.js >= 20. invd prints a short notice at
most once a day when a newer version exists (never in CI; `INVD_NO_UPDATE_NOTIFIER=1` turns it off).

From source:

```bash
git clone https://github.com/outraday-org/invinite-data-cli.git
cd invinite-data-cli
pnpm install
pnpm build
npm link
```

## Authentication

```bash
invd auth login                    # browser sign-in; stores a revocable key
invd auth login --no-browser       # SSH session: print the URL, paste the redirect address back
cat key.txt | invd auth login --with-token   # an existing key from stdin
invd auth status                   # which key is active, where it comes from, whose account (free)
invd auth status --offline --json  # the same without calling the API
invd auth token                    # print the active key (for curl and scripts)
invd auth logout                   # revoke the login and clear the stored key
```

The key belongs to the Invinite Data account you sign in with, and every call made with it is billed to that account.
Create or revoke keys at https://data.invinite.com/keys. A Free sign-in creates a key only while fewer than three Free
accounts created one from the same network that day; past that limit the browser page says so (try again tomorrow, or
use a paid account).

The active key is resolved in this order:

1. `INVD_API_KEY`
2. `INVINITE_DATA_API_KEY` (the 3.x name, still read)
3. `./.env` in the current directory (either name)
4. the OS keychain (via the optional `keytar` package)
5. `api_key` in the global `invd.toml`

```bash
curl -H "Authorization: Bearer $(invd auth token)" https://api.data.invinite.com/v1/me
```

## The command grammar

Commands are noun-verb over the API's groups:

| Group | What it reads |
|---|---|
| `instruments` | everything exchange-traded: stocks, ETFs, closed-end funds and ETNs; `get` prints the `type`, a fund's `structure` and the `datasets` served for it first |
| `companies` | operating companies: list, profile, fiscal periods (a fund is `invd funds`) |
| `funds` | ETFs and closed-end funds: list, profile, holdings (the freshest composition, the header names its source and as-of date), sector / country / asset-class weights |
| `dividends`, `splits` | dividends and splits of any instrument (a stock, a fund, an ETN) |
| `filers` | every SEC filer (13F managers, pre-IPO issuers, former registrants), listed or not; a 13F manager's portfolio (`filers holdings`) and its changes (`filers holding-changes`) |
| `financials` | statements: standardized or as-reported, summary / detailed / presentation, point in time; the debt maturity schedules of 10-K / 10-Q filings (`financials debt-schedules`) |
| `metrics` | ratios, growth, CAGR, the latest metrics of named companies side by side (`metrics matrix`), the explanation of one standardized fact, and every filed value of one fact (`metrics vintages`) |
| `screen` | screen operating companies by their latest metrics with repeated `--filter field:operator[:value]` (flat AND) or grouped `where` JSON via `--body` / `--body-file` / `--body-file -` |
| `segments` | revenue/cost breakdowns and business operating income, D&A, assets, goodwill and capex |
| `filings` | SEC filings, their numeric and text facts, review chains, dataset releases |
| `bulk` | bulk exports and SEC data sets as files (all plans): Screener metrics exports with incremental `--update`, raw SEC release files, parsed period files (`csv_gz`, `parquet`) and company export jobs, saved with `--out` / `--save` |
| `documents` | immutable SEC filing document versions: blocks, pages, sections, figures, fact places |
| `events` | earnings calls and other corporate events: transcripts, Q&A, slides, audio, call analytics |
| `guidance` | guidance items (numeric and statements), KPI mentions, KPI series (`guidance kpi-series`) and reported non-GAAP figures with their reconciliation (`guidance non-gaap`) |
| `people` | executives and analysts, and who took part in which event |
| `holders` | who holds ONE stock or fund: `--source 13f` (13F managers), `nport` (funds' N-PORT reports), `issuer_file` (ETF issuer files), `13dg` (current 13D / 13G holders above 5 %), or without `--source` an overview with one section per source; `holders changes` = 13F quarter-over-quarter changes |
| `insider-trades` | Form 4 transactions (trade date, owner CIK, derivative and 10b5-1 flags where the SEC Form 3/4/5 dataset has them), historical Form 3/4/5 holdings (`insider-trades holdings`), latest reported positions (`insider-trades positions`), and the sums of a period per person and transaction code (`insider-trades summary`), by company or insider (`--owner`) |
| `politicians` | members of Congress (STOCK Act): `politicians list`, `get`, `trades` (the newest across Congress without a politician), `portfolio --as-of` (estimated from filed ranges) and `performance` (estimated index); each trade row has `returns_after` |
| `ownership` | Schedule 13D / 13G filings of holders above 5 % (`ownership beneficial`, by company, by reporting person with `--filer`, or the whole market's filings of one week) and Form 144 notices of planned insider sales with their matching Form 4 sales (`ownership sale-notices`, by company, by seller with `--owner`, or market-wide for one week) |
| `investor-documents` | company-published documents (annual reports, decks, letters) |
| `news` | news from SEC filings and the companies' own newsrooms, with attribution |
| `search` | full-text search over filings, transcripts, investor documents and news |
| `ipos`, `offerings`, `market` | offerings from registration to listing, with pre-IPO statements (`ipos financials`); Form D private offerings; US market holidays |
| `catalog` | static catalogs: metrics, sections, forms, event types, document kinds, mapping rules, exchanges, sectors, sector KPIs (`catalog kpis`) |
| `me` | your account and usage (free) |
| `alerts`, `webhooks`, `alert-events` | alert rules (filings, news, halts, dividends, earnings calls and results, metrics, countdowns …), the webhook endpoints their events are delivered to, and the event log (pull feed; `invd alert-events tail` follows it) |
| `scripts`, `script-versions`, `alert-templates` | hosted chartlang scripts for `script` alerts (`invd scripts upload` reads a file) and their versions; the built-in templates of `indicator` alerts |
| `alert-users` | your own end users on the alerts platform (B2B2C): per-user limits and usage, pause / resume, erasure; the account defaults are `invd me alert-user-defaults-get\|alert-user-defaults-update` |

Plus the hand-written `api`, `auth`, `config`, `plugin`, `agent-setup`, `completion`, `alert-events tail` and `scripts upload`.

**The first positional is the natural key.** On company lists it is a ticker or CIK, and several are allowed; on the
symbol commands (`filings`, `dividends`, `splits`, `search filings --symbol`) any instrument's ticker; `invd holders`
takes ONE symbol. `invd instruments get <symbol>` says what a ticker is and what is served for it:

```bash
invd financials AAPL MSFT GOOGL --fiscal-year 2025
invd filings 0000320193 --form 8-K --items 2.02
invd insider-trades AAPL --kind purchase              # market purchases only (also sale, grant, gift, …)
```

On a member command it is the member's id:

```bash
invd companies get AAPL
invd filings get 0000320193-26-000026
invd filers get 0000102909
invd events transcript <event_id>
```

**`list` is a group's default subcommand**, so `invd filings AAPL --form 10-K` is `invd filings list AAPL --form 10-K`,
and `invd events AAPL` lists Apple's calls.

**Events by fiscal period.** Every command that takes an `event_id` also takes a company and a fiscal period in its
place; invd resolves the event through `GET /v1/events` and says so on stderr:

```bash
invd events transcript NVDA 2026Q3
invd events qa AAPL 2026Q4
invd events press-release MSFT 2026Q1
```

`invd <group> --help` lists a group's actions; `invd <group> <action> --help` lists every flag with the API's own
description, the credit cost and plan, and the fields of each row.

All subscriptions, the Free trial (100 credits once) and existing prepaid accounts share ordinary reads, searches, and bulk data (exports and ready-made SEC files).
Credit limits, rate limits, usage rights and delivery holds still apply. In JSON dry runs, `tier` is the API
subscription floor, not an upgrade requirement for an operation marked `free_trial: true`. Alerts and
webhooks need a paid plan (Lite and up), and the WebSocket needs Pro or Enterprise.

### Delivery limits

Alerts, per account and UTC day:

| Plan | Logged matches | Delivery attempts (retries included) |
|---|---|---|
| Lite (and pay as you go) | 1,000 | 3,000 |
| Standard | 10,000 | 30,000 |
| Pro / Enterprise | 50,000 | 150,000 |

A match above the limit is neither logged nor delivered, and the day's first refusal sends one
`account.fire_cap_reached`. When the delivery attempts are used up, queued deliveries wait for the next day. An
Enterprise contract can set its own rule quota and match limit.

The WebSocket (`WS /v1/stream`; `invd` has no command for it) allows 600 messages per minute, 1 GB per UTC day and
24 hours per connection (close codes 4031, 4032 and 4010).

Archived audio, slides and documents, SEC mirror files and Bulk downloads and exports have daily budgets per account;
live audio is limited to 4 concurrent sessions of at most 6 hours. A download command past its budget answers 429
`rate_limited` with `Retry-After` and costs no credits. An ordinary read past a budget is still served, without the
file link.

## Examples

### Companies and filers

```bash
invd companies list -q apple
invd companies get AAPL --expand coverage
invd companies fiscal-periods AAPL
invd dividends AAPL --ex-date-gte 2024-01-01
invd dividends summary AAPL
invd splits AAPL
invd filers list -q berkshire
invd filers get 0000102909
```

### Instruments and funds

```bash
invd instruments get TQQQ                           # type, structure and datasets first
invd instruments get 019a1234567870008000123456789abc  # or by permanent 32-hex UUIDv7 instrument ID
invd instruments list -q ultra -t etf -e XNAS       # ETFs on Nasdaq whose name or ticker matches
invd instruments list --cusip 543518104             # a security by its CUSIP (or --isin US5435181046)
invd instruments list --instrument-id 019a1234567870008000123456789abc  # exact lookup by permanent ID
invd funds list --type etf
invd funds get SPY                                  # net assets, expense ratio, advisers, share classes
invd funds holdings SPY                             # the freshest composition (header: source · as of)
invd funds holdings SPY --as-of 2026-11-10          # the composition stored on or before a day
invd funds weights SPY --dimension sector           # sector weights (country, asset_class; a comma list)
invd dividends TQQQ
invd dividends --instrument-id 019a1234567870008000123456789abc  # dividends by permanent ID (or comma list, up to 50)
invd splits --instrument-id 019a1234567870008000123456789abc     # splits by permanent ID
invd filings SPY --form N-CSR
```

An ETF that is an exchange-traded trust (GLD, IBIT: `structure` `exchange_traded_trust`) files no holdings report:
`invd funds holdings GLD` answers one `not_covered` error that names what is served for it.

### Financial statements

`invd financials` is one command over the six statement operations:

| Flag | Values |
|---|---|
| `--basis` | `standardized` (default) or `as-reported` |
| `--view` | `summary` (default), `detailed` (formula and source lineage) or `presentation` (the statement tree) |
| `-s, --statement` | any of `income-statement`, `balance-sheet`, `cash-flow` (default all three) |
| `-p, --period` | `annual`, `quarterly`, `ytd`, `ttm`; absent: `quarterly` with `--fiscal-quarter` 1–3, else `annual` |
| `-y, --fiscal-year`, `-q, --fiscal-quarter` | one fiscal period |
| `--fiscal-year-gte` / `-gt` / `-lte` / `-lt` | a range of fiscal years |
| `--as-of` | point in time: the newest rendering of each period filed on or before that day |
| `--filing` | pin the rendering of one filing (accession) |
| `--reported-only` | all six variants (`standardized` and `as-reported`): keep only `quality === "reported"` plus structural ancestors |
| `--display-sign` | as-reported only (`as_filed` or `cash_flow_direction`) |
| `--metrics` | a comma list to keep inside `facts`: metric ids (standardized) or XBRL concepts (as-reported); the presentation view keeps each with its path |

```bash
invd financials AAPL                                         # annual, all three statements
invd financials AAPL --period quarterly --limit 4
invd financials AAPL -s income-statement --view detailed --json
invd financials AAPL --basis as-reported --view presentation -s balance-sheet
invd financials AAPL --as-of 2025-01-31 --fiscal-year-gte 2020
invd financials AAPL --filing 0000320193-25-000079
invd financials AAPL MSFT GOOGL --fiscal-year 2025           # several companies, one period: a snapshot
invd financials AAPL -s income-statement --reported-only --json
invd financials AAPL --basis as-reported --reported-only --display-sign cash_flow_direction -s cash-flow
invd financials ASML -p annual --view detailed --json        # foreign 20-F issuer in original currency (EUR)
invd financials SPOT -p quarterly --view detailed --json     # foreign issuer with qualified 6-K interim periods
invd financials AAPL -s income-statement --metrics is_total_revenue,is_net_income
invd financials AAPL --basis as-reported --metrics Revenues,NetIncomeLoss
```

Standardized values are keyed by `metric_id`; `invd catalog metrics` lists them.

As-reported statements include the breakdown rows a filing prints on the statement itself (Products / Services, or
basic EPS per share class): a header row, the members and the total when the filing prints one. In JSON they are tree
nodes with `dimensions` (presentation) or the `member_facts` list (summary, detailed); `key` identifies a line across
periods, and the table output is unchanged.

```bash
invd financials FVAV --basis as-reported --view presentation -s income-statement --fiscal-year 2026 --fiscal-quarter 3 --json
```

`invd financials debt-schedules` reads the debt maturity tables of ONE company's 10-K / 10-Q filings, one line per
printed bucket (exact amounts in the table's currency; a printed dash is `printed dash`, not a zero). `--json` keeps
the accession, source URL and XBRL concept of each value.

```bash
invd financials debt-schedules AAPL                          # the last 3,660 days, newest report first
invd financials debt-schedules AAPL -p annual --period-end-gte 2016-01-01 --all
invd financials debt-schedules AAPL --accession 0000320193-18-000145 --json
```

### Metrics and segments

`metrics ratios|growth|cagr` and `segments list|list-detailed` read history with `--as-of YYYY-MM-DD` (the newest
rendering of each period filed on or before that New York day) or `--filing <accession>` (one filing's rendering);
send one of them, not both. `screen` and `metrics matrix` take only `--as-of` and compare the archived company
snapshots of that day. Historical values use today's calculation rules. History that is not stored is a gap, never a
current value: companies drop out of the rows or `meta.coverage` says `partial` / `pending` (stderr; `--json` keeps
`meta`). A period without an eligible closing price has no valuation ratios (`missing_price`).

```bash
invd metrics ratios AAPL -p annual --as-of 2025-01-31
invd segments list AAPL -p annual --filing 0000320193-25-000079
invd screen --filter ratio_gross_margin_pct:gte:40 --basis ttm --as-of 2025-01-31
invd metrics matrix AAPL MSFT --metrics is_total_revenue --basis annual --as-of 2025-01-31
```

```bash
invd catalog metrics --statement income-statement
invd metrics ratios AAPL -p annual --category profitability,valuation
invd metrics growth MSFT -p quarterly --basis yoy
invd metrics cagr AAPL MSFT -p annual --horizon 5
invd metrics ratios AAPL -p annual --category efficiency     # turnover ratios
invd metrics explain "0000320193|is_total_revenue|annual|2026|4"
invd metrics vintages AAPL -c RevenueFromContractWithCustomerExcludingAssessedTax -e 2024-09-28           # every value filed for one fact
invd catalog screen-fields                                                                                  # the screen fields (every plan)
invd screen --filter sector:in:Technology --filter ratio_gross_margin_pct:gte:40 --basis ttm               # screen
invd metrics matrix AAPL MSFT --metrics is_total_revenue,ratio_gross_margin_pct --basis annual             # named companies
invd segments list AAPL -p annual --metric is_total_revenue
invd segments list-detailed AAPL -p annual
```

Use `--segment-id` for a segment category (a comma list selects several); `--metric` still filters the statement metric ID (for example
`is_operating_income`). Omitted `--segment-id` returns every category, unlike invinite's separate app/agent default.
The twelve categories are:

| Category | Segment ID |
|---|---|
| Product revenue | `seg_revenue_product` |
| Geographic revenue | `seg_revenue_geographic` |
| Business revenue | `seg_revenue_business_segment` |
| Cost of revenue | `seg_cost_of_revenue_business_segment` |
| Research and development | `seg_research_and_development_expenses_business_segment` |
| Selling and marketing | `seg_selling_and_marketing_expenses_business_segment` |
| General and administrative | `seg_general_and_administrative_expenses_business_segment` |
| Operating income | `seg_operating_income_business_segment` |
| Depreciation and amortization | `seg_depreciation_and_amortization_business_segment` |
| Assets | `seg_total_assets_business_segment` |
| Goodwill | `seg_goodwill_business_segment` |
| Capital expenditure | `seg_capital_expenditure_business_segment` |

The five new metrics exist only on the business-segment axis. Assets and goodwill are period-end values, without
TTM/YTD or invented fourth quarters. Segment operating income need not sum to company income.
`segments list` serves each row's own currency; `segments list-detailed` adds reconciling-member roles,
reconciliation status and member-link evidence. Use JSON when inspecting those fields.

```bash
invd segments list AMZN -p annual --segment-id seg_operating_income_business_segment --json
invd segments list AMZN -p quarterly --segment-id seg_total_assets_business_segment --json
invd segments list-detailed AMZN -p annual --segment-id seg_revenue_product --follow-links --json
```

One quarter of one fiscal year: `--fiscal-quarter` with `--fiscal-year-gte` = `--fiscal-year-lte` and `-p quarterly`,
`ytd` or `ttm` (`invd segments list AAPL -p quarterly --fiscal-year-gte 2026 --fiscal-year-lte 2026 --fiscal-quarter 4`).

`--follow-links` is opt-in; `--no-follow-links` keeps the default. It adds earlier rename/merge predecessor rows;
splits are described but never followed. Keep merger components separate, without silently summing them.
Only in following mode, `via_link` marks copies, `source_member` names their original member, and `source_row_id`
identifies the original derived segment row. Combine that row ID with the target `dimensions` for a pivot key;
it is not a raw SEC fact ID or an input to fact-explanation commands.
`matched_periods` identifies the proved overlaps, not numerical equivalence across every historical period.
History reaches only as far back as retained filing evidence.

### SEC filings and documents

```bash
invd filings AAPL --form 10-K --limit 1
invd filings get 0000320193-26-000026 --expand documents
invd filings facts 0000320193-26-000026 --tag us-gaap:Revenues
invd filings notes 0000320193-26-000026
invd filings review-chain 0000320193-26-000026
invd catalog sections --form 10-K
invd catalog exchanges
invd catalog sectors
invd documents sections <accession> --name <file>
invd documents get <accession> --name <file> --blocks b00012-b00040 --footnotes
invd documents get <accession> --name <file> --pages 1-3
invd documents figure <accession> --name <file> --block-id b57
invd search filings "chief financial officer" --symbol AAPL --form 8-K --item 5.02
invd search filings "Apple Operations" --symbol AAPL --exhibit-type EX-21.1   # only the subsidiaries exhibit
```

### Bulk data (metrics exports and SEC files)

All bulk operations are available on every plan (including Free trial, up to 5 exports/day). Exports cost **1 credit per 1,000 values** (rows × requested columns, min 5; 0 for an empty update), and ready-made SEC files cost **1 credit per MB**. Signed download URLs are valid for **1 hour** and are printed as `<hidden: valid until …>`; `--print-url` prints the URL without downloading (never store or share it). Export files are retained for **24 hours**; requesting a fresh link for an already-paid file is free.

`--out <dir>` and `--save <file>` imply `--wait` (polling starts at 2 s, backing off to 60 s). Pass `--max-credits <n>` to cap the debit before downloading; a 402 credit refusal exits 6 naming `credits_required` and `export_id`.

```bash
invd bulk export --dataset metrics --columns "*" --out .
invd bulk export --dataset metrics --columns is_total_revenue,ratio_net_margin_pct --save metrics.csv
invd bulk export --update metrics.csv
invd bulk export --dataset metrics --columns is_total_revenue --as-of 2025-12-31 --save metrics-2025.csv
invd bulk files --dataset f13 --kind parsed --format parquet
invd bulk download bf_01JDXQ8M6V3S2T4N5P7R9K0W1Y --out .
invd bulk download bf_01JDXQ8M6V3S2T4N5P7R9K0W1Y --print-url
invd bulk export --dataset f13 --company AAPL,MSFT --date-field period_of_report --from 2025-01-01 --to 2026-09-30 --format parquet --out .
invd bulk exports
invd bulk export-status bx_01JDXR2A4B6C8D0E2F4G6H8J0K
invd bulk export-download bx_01JDXR2A4B6C8D0E2F4G6H8J0K --out downloads
```

#### The update contract (`--update <file>`)

Saving a latest `metrics` export writes a Sidecar v1 file (`<file>.invd.json`, shared with the Python and TypeScript SDKs). Refresh a saved CSV or CSV.GZ file in place with `invd bulk export --update <file>` (never by ordering a new full export). Parquet files are refused with the DuckDB statement to apply a raw update.

1. **What you send.** `update_of` = the `export_id` of the last export applied to your file. The server reuses that export's columns, basis, companies and `include_delisted`.
2. **What you get.** A file with ONLY the rows that changed since that export, never the whole universe (`kind: update`, file name starting with `invinite-metrics-changes-`). It can have zero data rows.
3. **Whole rows.** A changed company arrives as its complete row with every column of your file, not only the changed cells.
4. **How to apply.** The first column is `change`. `upsert`: replace the row with the same key (`cik` for `metrics`) or append it when new. `remove`: delete the row with that key (empty value cells; removing a key you do not have is a no-op).
5. **How to go on.** Keep the new `export_id` as your next `update_of` — even if you skipped a day or a month. Applying the same update twice is harmless.
6. **What it costs.** 1 credit per 1,000 values of `upsert` rows (min 5). Zero `upsert` rows = 0 credits (`Already current. 0 credits.`). `remove` rows are free (and removal-only updates are still applied).
7. **Its limits.** Today's values only (not `--as-of` or `--from` / `--to`). The named export must be yours, `metrics`, finished, and at most 60 days old (else 400 `update_base_unusable`). Price-based fields (market, valuation, profile, dividend) change daily: keep them in a separate small full export.

A hand-edited data file is refused with exit 2 unless you pass `--force` (which rebuilds cleanly from the saved selection instead of merging corrupt data). Updates lock the file path and commit through a recoverable journal so an interrupted run leaves the previous file and sidecar intact.

A filing's `documents` are read by accession and `filename`; cite a passage by accession, `filename` and
`block_id` (and the printed page label when present). `search filings` costs 2 credits a page.

### Earnings calls and events

```bash
invd events AAPL                                    # calendar and history (earnings calls by default)
invd events AAPL --status upcoming
invd events list AAPL --type all --sort -scheduled_at --limit 10
invd events get AAPL 2026Q4                         # + the 8-K (results_filing) and 10-K (periodic_report) accessions; --json: both objects
invd events transcript AAPL 2026Q3                  # by turn with time and speaker, long turns in paragraphs; piped or --json: JSON
invd events transcript-text AAPL 2026Q3 --split sections
invd events outline AAPL 2026Q3                     # topics and question titles with times (1 credit): read it first
invd events qa AAPL 2026Q3
invd events comparison AAPL 2026Q3                  # vs the previous call: tone, hedging, new and dropped topics
invd events stats AAPL 2026Q3
invd events press-release AAPL 2026Q3
invd events slides AAPL 2026Q3 --pages 1-5
invd events price-attribution AAPL 2026Q3
invd events transcript-versions <event_id>
invd events transcript-diff <event_id>                 # newest text against the one before
invd guidance AAPL --event <event_id>
invd guidance kpis AAPL --metric subscribers
invd guidance non-gaap NVDA --metric eps_adjusted_diluted       # adjusted figures with GAAP start and adjustment lines
invd guidance kpi-series DAL --kpi load_factor --period-kind quarter
invd catalog kpis --sector airlines
invd people list AAPL --role analyst
invd people get <person_id>                          # + image_url (a photo or the company / firm logo; empty = show initials)
invd people list AAPL --fields name,image_url,image_kind --json
invd search transcripts "gross margin"
invd search transcripts "gross margin" --company AAPL,MSFT
invd search transcripts "gross margin" --company AAPL --type qa
```

Every `*_ms` field is milliseconds from the call's start; cite it as `[m:ss]`.

### Ownership and insiders

```bash
invd holders NVDA                                   # overview: each source's top holders, total and as-of date
invd holders --instrument-id 019a1234567870008000123456789abc --source 13f  # holders by permanent ID
invd holders NVDA --source 13f                      # 13F managers (quarter end), paged
invd holders AAPL --source 13f --period-end 2026-06-30 --instruments all
invd holders NVDA --source nport                    # funds holding it (each fund's latest N-PORT report)
invd holders NVDA --source issuer_file              # ETFs whose own holdings file holds it
invd holders LOOP --source 13dg                     # holders above 5 % by their current 13D / 13G filing
invd holders SPY --source 13f                       # who holds a fund
invd holders changes AAPL --type new,sold_out       # 13F changes quarter over quarter
invd filers holdings 0000102909                     # one 13F manager's portfolio
invd filers holding-changes 0000102909
# 13F history (Data API 15.4): calendar quarter ends, at most 40 quarters, newest quarter first; each page is one
# call; 13F history is still being loaded (to 8 quarters) and a quarter not loaded yet reads quarter_unavailable
invd holders AAPL --source 13f --period-end-gte 2025-09-30 --period-end-lte 2026-09-30   # holders over time
invd filers holdings 0000102909 --period-end-gte 2025-09-30 --all                        # a portfolio over time
invd holders changes AAPL --filer 0000102909 --period-end-gte 2025-09-30                 # one position's change history
invd filers holding-changes 0000102909 --period-end-gte 2026-03-31
invd filings holdings 0001067983-26-000004          # one 13F-HR or NPORT-P filing's lines as filed
invd insider-trades AAPL --filed-at-gte 2026-01-01
invd insider-trades NVDA --transaction-date-gte 2026-10-01 --is-derivative false
invd insider-trades get 0001127602-26-012345:1
invd insider-trades list --owner 0001214156          # one insider's trades across every issuer
invd insider-trades holdings AAPL                   # Form 3/4/5 holdings (latest first)
invd insider-trades holdings --owner 0001214156 --as-of-gte 2026-01-01
invd insider-trades insiders jobs                   # find an insider by name (roles per company)
invd insider-trades portfolio 0001214156            # the valued portfolio (exact shares, weights, sectors)
invd insider-trades portfolio steven-jobs --as-of 2011-09-30
invd insider-trades changes 0001214156 --change increased
invd insider-trades performance 0001214156          # time-weighted index
invd politicians list pelosi
invd politicians trades P000197
invd politicians portfolio nancy-pelosi --as-of 2026-01-02
invd politicians performance nancy-pelosi
invd ownership beneficial AAPL                      # latest 13D / 13G filing per holder and class
invd ownership beneficial AAPL --filer 0000102909 --no-current   # one holder's 13G amendment chain
invd ownership beneficial --filer 0001517137 --type activist     # one holder's activist filings across companies
invd ownership sale-notices AAPL --filed-at-gte 2026-01-01       # Form 144 notices of planned insider sales
invd ownership sale-notices --owner 0001214156                   # one seller's notices across issuers
invd ownership beneficial                                         # every company's 13D / 13G filings of the last 7 days
invd ownership sale-notices --filed-at-gte 2026-12-01 --filed-at-lte 2026-12-07   # market-wide, one week
```

### Latest reported insider positions

```bash
invd insider-trades positions AAPL
invd insider-trades positions --owner 0001214156
invd insider-trades positions AAPL --owner 0001214156 --include-unresolved
invd insider-trades positions AAPL --jq '.meta.summaries[].totals'
invd insider-trades positions AAPL --all --jq '.data[]'
invd insider-trades position opaque-position-id --json
invd insider-trades position-observations opaque-position-id --all
```

`positions` defaults to open, resolved records. The full-filter unresolved count is always
available in `meta.unresolved_count` and on stderr. With `--include-unresolved`, an issue has
a drilldown `id`, a null `position_id` and its own evidence. The latest report date can lag
later changes. Position and stock-equivalent quantities are exact decimal strings or null
when unknown. Each summary scope separates reported stock, other potential stock and
performance targets. A target records a conditional amount. `insider-trades holdings` reads
historical filings.

Use the record `id` from the list for detail and source observations; both serve the newest reported
evidence. Single-page `--json` retains the full envelope with readiness, exclusions, summary and cursor.
Extract summary totals from a single page, even when `data` is empty. In a walk, `--jq` runs on every page
body, so `.data[]` streams rows and a summary expression would repeat the full-filter summary. JSONL and CSV
walks contain only row data.

To resume an interrupted walk, reuse its printed cursor with the same filters. A cursor expires: if the API
returns `restart_required`, start the list again and replace the previous output.

### News, investor documents, IPOs, market

```bash
invd news list
invd news AAPL --published-at-gte 2026-11-01T00:00:00Z
invd news get <id>
invd news text <id>
invd news announcements AAPL --topic product_launch
invd search news buyback
invd search news buyback --company AAPL
invd search news buyback --company AAPL,MSFT
invd investor-documents AAPL --kind investor_presentation
invd search investor-documents "capital allocation" --company AAPL
invd ipos list --stage priced
invd offerings 0001318605                           # Form D private offerings of an issuer
invd offerings get 021-528681                       # one offering (its Form D file number)
invd filers get 0000036405 --expand fund,private_offerings
invd market holidays --date-gte 2026-01-01
```

Every news item carries `attribution` (publisher, `source_url`, `published_at`, and the form and accession of a
filing): name the publisher and link the source whenever you show a headline or summary.

### Pre-IPO financial statements

List IPOs and take an `ipo_id` from the results, not a ticker. Replace the example offering ID and filing
accession below with values from your offering. `has_financials` is `true` for available structured statements,
`false` for confirmed absence, and `null` or omitted when availability is not established.

```bash
invd ipos list --stage registered --json ipo_id,issuer_name,has_financials
invd ipos get r-0002137779-333-299912 --json
invd ipos financials r-0002137779-333-299912 --statement income --json
invd ipos financials r-0002137779-333-299912 --statement income --basis standardized --reported-only --with-formula --json
invd ipos financials r-0002137779-333-299912 --statement balance --filing 0001193125-26-452284 --json
invd ipos financials r-0002137779-333-299912 --statement income --as-of 2026-12-01 --json
```

One IPO is one entry, also when the company filed several SEC registrations for it; an `ipo_id` handed out earlier
keeps answering with the current one, and the statements of an entry are those of its main registration.

The command serves structured registration statements as filed, with calendar period dates, source accessions and
forms, and no fiscal labels. `period_kind` distinguishes an instant from a duration even when `period_start` is null.
A non-null `currency` is the statement's own ISO 4217 reporting currency (not always USD); keep missing dates and
currency unknown rather than guessing them from the statement name or a raw `$` unit.
`--statement` takes `income`, `balance` or `cash_flow`; omit it to read all three. Without
`--filing`, the offering's current publication is used; supply an exact accession to read a retained filing from
the same offering. These periods are not part of `invd financials`.

A 404 `not_covered` with `meta.reason: no_structured_statements` is confirmed absence, not an outage. The
structured problem is the `error` of the `--json` object (exit 3). Successful `pending` and `partial` coverage does not
establish absence even when the period list is empty; a 503 `unavailable` is a retryable failure (exit 1). If
using the API-side projection `--fields`, request `--fields periods,meta,coverage_gaps` to retain coverage and any
known HTML gaps. An omitted `coverage_gaps` list does not prove complete coverage. A period can contain undated
opening cash in `undated_positions` with a filing citation and no usable date. Treat it as display evidence, not a
dated fact or part of a total, even if it is the only evidence returned while coverage is pending. `balance_basis`
is `annual` or `interim` when the HTML establishes it. Local `--json [fields]` output selection does not prune the
API response.

### Account and alerts

```bash
invd me show
invd me usage --days 7
invd webhooks create --url https://hooks.example.com/invinite-alerts
invd alerts create --body '{"type":"filing","condition":{"symbols":["AAPL"],"form_types":["8-K"]},"trigger":{"mode":"every_time"},"webhook_ids":["<whk-id>"]}'
invd alerts list
invd alerts test <alert-id>
invd webhooks deliveries <whk-id>
invd alert-events tail
```

An alert fires an event into the pull feed (`invd alert-events list --after <event-id>`) and to its webhooks. A
webhook's signing secret is printed once on create (`invd webhooks rotate-secret` issues a new one).
`invd alert-events tail` polls the feed every 2 s (one metered request each, `--interval` changes it) and prints each
new event as one JSON line; Ctrl-C prints the `--after` that resumes. With `--jsonl` each event is a `row` record and the last
record names the event to resume `after`.

End users (Data API 6.5): alerts you create for your own customers name them in `--external-user-id`; each id is an
end user with its own limits (unset = the account default, else none).

```bash
invd me alert-user-defaults-update --max-active-alerts 10          # every end user without its own value
invd alert-users update user_8812 --max-active-alerts 50 --max-fires-per-day 20
invd alert-users batch --body-file tiers.json                       # ≤ 500 upserts: map your own plans to limits
invd alerts create --validate-only --body '{"type":"filing","condition":{"symbols":["AAPL"],"form_types":["8-K"]},"external_user_id":"user_8812"}'
invd alert-users list
invd alert-users pause user_8812                                    # no fires, no creates; resume re-arms
invd alert-users resume user_8812
invd alert-users delete user_8812                                   # erasure: alerts, events, deliveries (asks a person)
```

A create beyond a limit answers `403 alert_user_limit_reached`, a create for a paused user `403 alert_user_paused`.
`--validate-only` runs every check of a create and writes nothing (`204`, exit 0). Beyond `max_fires_per_day` a fire
stays in the feed with `delivery_skipped: "alert_user_fire_cap"` and one `alert_user.fire_cap_reached` event goes out.

### Hosted chartlang alerts

Since 7.3 (Data API 6.3) an alert can run chartlang at each bar close of one instrument: a `script` alert runs a
script you upload, an `indicator` alert a built-in template or a structured condition.

```bash
invd scripts upload ema-cross.chart                               # new script, version 1; prints status + diagnostics
invd scripts upload ema-cross.chart --script <script-id>          # the next version of that script
invd scripts list
invd script-versions list <script-id>
invd alerts create --body '{"type":"script","condition":{"symbol":"AAPL","interval":"5m","script_version_id":"<version-id>"},"trigger":{"mode":"every_time"}}'
invd alert-templates list
invd alerts create --body '{"type":"indicator","condition":{"symbol":"SPY","interval":"5m","template":{"key":"rsi-cross","inputs":{"level":30,"direction":"below"}}},"trigger":{"mode":"every_time"}}'
invd alerts create --validate-only --body '{"type":"indicator","condition":{"symbol":"AAPL","interval":"1d","evaluation":{"kind":"bar_close"},"condition":{"lhs":{"kind":"price","source":"close"},"comparator":"entering","rhs":{"kind":"indicator","indicator_id":"autoSr","series_key":"support-1-band","params":{"lookback":252,"leftBars":5,"rightBars":5,"atrLength":14,"minTouches":3,"touchSpacing":8,"minSpan":40,"maxZones":6,"correctionBars":128,"minWidthAtr":0.5,"breakBufferAtr":0.05,"mode":"atr","toleranceAtr":1}}}}'
```

`invd scripts upload <file>` sends the file (≤ 200 KB; the only import allowed is `@invinite-org/chartlang-core`) to
`POST /v1/scripts` (`--name`, default the file name; `--description`) or, with `--script <scr-id>`, to
`POST /v1/scripts/{id}/versions`. The API compiles it; the command prints the script id, the version id (`scv_…`, the
`script_version_id` of a `script` alert) and its alert ids (what `condition.alert_ids` may name, empty = all), then
one `file:line:column severity message` line per diagnostic. A compile error is still stored as a version but exits 1;
`--json` prints the API's answer as one object (with `ok: false` and `error` beside it on a compile error). A script holds at most 20 versions and an existing alert keeps its version. A
`script` alert takes the script's `inputs` and a `frequency` (`once_per_bar_close` default); an `indicator` alert
takes a `template` (`key` + `inputs` from `invd alert-templates list`) or a structured `condition` (`lhs`,
`comparator`, `rhs`) with optional `filters`. The last line checks a close entering the live first support band of
the automatic Support & Resistance Zones indicator (`autoSr`, `support-1-band`; bands take `entering` / `exiting`, the
`-upper` / `-lower` edges take crossings, bar close only); drop `--validate-only` to create it. Both watch `symbol` (+ `asset_class` for crypto) at `interval` (the
plan's shortest: LITE and pay as you go 1h, STANDARD 5m, PRO 1m; FREE has no alerts).

## Output

Data goes to stdout; progress, cost lines, questions, coverage notes and error messages go to stderr, so a pipe only ever
sees data. stderr has colour only when it is a terminal itself.

| Flag | Effect |
|---|---|
| (none) | a table on a terminal, tab-separated rows when piped |
| `--plain` | tab-separated rows without colour or decoration |
| `--json` | exactly one compact JSON object: the whole response body, or `{"ok":false,"error":{…}}` |
| `--json a,b` | the same with only those fields of each row (the fields are listed at the bottom of each command's `--help`) |
| `--jsonl`, `--jsonl a,b` | lists: one record per row, then one last record: `complete`, `partial` or `error` |
| `--output table\|plain\|json\|jsonl\|csv` | pick the format explicitly (`json` = `--json`; `jsonl` and `csv` are the rows alone) |
| `--jq <expr>` | filter the JSON (a built-in subset; falls back to a `jq` binary on the PATH) |
| `--fields a,b` | ask the server to prune the response (where the operation supports `fields=`) |

```bash
invd filings AAPL --form 10-K --json accession,filing_date
invd financials AAPL --jq '.data[0].period_end'
invd companies list -q bank --output csv > banks.csv
invd events AAPL --plain | cut -f1
```

### For scripts and agents

Read stdout and the exit code; never parse stderr.

| | `--json` | `--all --jsonl` |
|---|---|---|
| success | the API's body (an empty answer: `{"ok":true,"status":204}`) | `{"type":"row","data":{…}}` per row, then `{"type":"complete","rows":120,"has_more":false,"next_cursor":null,…}` |
| failure | `{"ok":false,"error":{…}}` | `{"type":"error","rows":0,"ok":false,"error":{…}}` |
| a batch with refused items (exit 7; exit 1 when all were refused) | the API's `results`, `ok: false` and `error` | |
| cut after some rows (exit 7, 130, 143) | the rows in `data`, `has_more`, the exact `next_cursor`, `ok: false` and `error` | the rows, then `{"type":"partial","rows":50,"next_cursor":"…","ok":false,"error":{…}}` |

`error` has `code`, `detail`, `remedy`, `action` (`edit`, `discover`, `wait`, `authenticate`, `ask`, `stop`), `retryable` (the
unchanged request may be sent again), and for wrong arguments `errors[]` with the parameter, the reason, what is expected and,
for a one-letter typo, the `suggestion`. An API error keeps every member the API sent, `request_id` for support included; an
error of `invd` itself has `origin: "cli"` and no request id. Treat an `action` you do not know as `stop`.

```bash
if answer=$(invd financials AAPL --period annual --limit 4 --json); then
  jq '.data[0]' <<< "$answer"
else
  code=$?                                       # the exit code of invd
  jq -r '.error | "\(.code): \(.remedy)"' <<< "$answer" >&2
  exit "$code"
fi
```

`--jq` and the row formats (`--output jsonl`, `--output csv`, plain `--all`) print rows only: on a failure read the exit code. When a
`jq` binary fails on an answer, the unfiltered answer is kept in a private temporary file named on stderr, because it was billed.
Without `--json` or `--jsonl` errors are on stderr alone. `output = json` in the configuration counts as `--json` on every
command that takes `--output`, and on `invd api`.

### Notes on the data

`NO_COLOR` / `FORCE_COLOR` control colour; `INVD_PAGER` (then `PAGER`) pages long output on a terminal. When a response's
`meta.coverage` is `pending` or `partial`, invd prints a note on stderr: few or no rows are then not proof of absence.
When supplied, `latest_processed_filing_date` is labelled **Latest processed filing**, including on complete answers.
It is a maximum successful filing date, not a completeness boundary. A holders overview labels that date only
beside its 13F section; quarter-wide partial coverage does not prove that one selected security is missing holders.
Research views suppress legacy unproven `through` labels; other sources retain genuine complete-through boundaries.
An `active` alert that waits for bars of history (`hold`) gets one stderr note on a table or plain answer; machine output has the field only.
A 13F range (`--period-end-gte` / `--period-end-lte`) adds one stderr note: how many quarters (or compared quarter
pairs) it covers and every one that is not complete (`unavailable — the store holds no 13F data for this quarter`,
`still processing`, …); a pair with a missing side reads `comparison unavailable` and has no change rows. A row's
quarter is its `as_of` (changes: `as_of` / `prior_as_of`). A range page can hold fewer rows than `--limit` while
another page follows: page with `--all` or the printed cursor, not until a short page. The range reads 13F managers
only (`holders` needs `--source 13f`; `holders changes` at most one `--filer`); a range with `--period-end` is a usage
error (exit 2).
Like the coverage note, the range note is written to stderr in every output format (`--json`, `--jq` and CSV
included), never to stdout; scripts read the same facts from the answer's `meta.periods` (`--json`).

### Pagination

Lists are cursor-paged. `--limit` sets the page size; `--cursor` takes the previous page's `next_cursor` (reuse it with
the same filters, or the API answers `cursor_mismatch`; `screen` and `metrics matrix` cursors also expire when the rows change). `--all` walks every page: the raw rows as JSONL, one object with `--json`, records
with `--jsonl`, or CSV with `--output csv`:

```bash
invd filings AAPL --all > aapl-filings.jsonl
invd holders AAPL --source 13f --all --output csv > aapl-holders.csv
invd filings AAPL --all --max-pages 5 --jsonl
invd filings AAPL --cursor eyJ2IjoyfQ
```

An `--all` cut short by a failure after some rows exits 7 and names the `--cursor` to resume from, so no page is paid for
twice; the rows already read are printed in every format. Ctrl-C does the same and exits 130. A walk ends after 1,000 pages
(`--max-pages`), and when the API repeats a cursor. A throttled page is asked for again after the API's `Retry-After` (at most
5 times, 30 s each); a page that timed out is not, because it may have been billed.

### Credits

```bash
invd filings AAPL --all --dry-run        # the request plan and credit estimate; sends nothing
invd search filings "going concern" --show-cost
invd me usage                            # plan, included credits left, spend by family and key (free)
```

`--dry-run` prints the request(s) and the estimate from the spec's `x-credits` without sending anything.
`--show-cost` (or `INVD_SHOW_COST=1`) prints the credits a command cost to stderr. An `--all` walk whose page costs at
least `confirm_credits` (default 10) asks before running; `--yes` accepts the cost, `--no-input` fails instead of asking.
Review the estimate before confirming an `--all` search.

### What asks a person

A delete (also inside `alerts batch`), `webhooks rotate-secret`, `webhooks test` and `alerts test` cannot be undone or reach a third party. They ask at the
terminal, `invd api` included, and no flag answers for the person: in a pipe, in CI and with `--no-input` they exit 2 with
`code: "approval_required"` and send nothing. `--dry-run` shows the request and what it does. A change an AI assistant
prepared is decided on its approval page, never with `invd`.

### Files

Commands whose response points to a file take `--save <file>`; one whose answer states the file's name (the bulk data
downloads) also takes `--out <dir>` to save it under that name (`--force` replaces an existing file). The download's size and SHA-256 are verified before it lands; a
mismatch exits 5. A bulk data download (`invd bulk download`, `export-download`) answers a signed URL valid for 15
minutes: it is hidden in the printed answer (`--print-url` prints it instead of downloading), and an expired one is
asked for once more.

```bash
invd events transcript AAPL 2026Q3 --save aapl-q3.pdf
invd events audio AAPL 2026Q3 --save aapl-q3.m4a
invd news get <id> --save item.pdf
invd investor-documents get <document_id> --save report.pdf
invd bulk download <file_id> --out downloads
```

## `invd api`: any API path

The escape hatch for anything the command tree lacks:

```bash
invd api /v1/companies/AAPL
invd api GET /v1/filings?symbol=AAPL --paginate --jq '.data[].accession'
invd api GET /v1/holders -F symbol=AAPL -F source=13f -F limit=100
invd api POST /v1/alerts --input alert.json
invd api DELETE /v1/alerts/<id>                      # asks a person
invd api /v1/filings?symbol=AAPL --paginate --jsonl
invd api GET /v1/me -H 'Accept: application/json' --dry-run
```

`-F key=value` and `-f key=value` are query parameters on GET / DELETE, sent as typed, and JSON body fields otherwise. In a
body `-F` is typed (numbers, `true` / `false`, `null`; a number that would lose digits, such as a CIK with leading zeros, stays text) and
`-f` always a string; `-F key=@file` reads a file. `--paginate` follows `next_cursor` of a read (`--max-pages` bounds it).
`--json` and `--jsonl` are the same channel as on every other command; without them the body is printed indented.

## Configuration

```bash
invd config list                     # every setting, its value and where it comes from
invd config get output
invd config set output json
invd config set base_url http://localhost:4000 --local
invd config set confirm_credits 50
invd config unset pager
invd config path
```

| Setting | Env | Meaning |
|---|---|---|
| `base_url` | `INVD_BASE_URL` | API base URL |
| `output` | `INVD_OUTPUT` | default output format |
| `confirm_credits` | `INVD_CONFIRM_CREDITS` | page cost at which an `--all` walk asks first (default 10) |
| `timeout_seconds` | `INVD_TIMEOUT_SECONDS` | longest wait for one API answer (default 60, 1 to 600) |
| `pager` | `INVD_PAGER` | pager for long terminal output |
| `api_key` | `INVD_API_KEY` | the key (global file only; prefer `invd auth login`) |

The global file is `$XDG_CONFIG_HOME/invinite/invd.toml` (`~/.config/invinite/invd.toml`; `%APPDATA%\invinite` on
Windows; `INVD_CONFIG_DIR` replaces the directory). The directory is shared with the Web CLI `inv` (`config.json`); invd
touches only `invd.toml` and its update check (`invd-update-check.json`) there, and keys are never shared. `--local` writes `./.invd.toml` for this project.
Precedence: flags > environment > `./.invd.toml` > `invd.toml`. A project file
never holds `api_key`, and its `base_url` may only name a loopback host (`localhost`, `127.0.0.1`, `[::1]`): a cloned
repository cannot send your key elsewhere. `invd api` likewise refuses an absolute URL on another host. The settings of
an older install (`~/.config/invd/config.toml` of 4.x / 5.x, else the 3.x file) are carried into `invd.toml` once,
with one line on stderr; the old file is left in place.

## AI agents

### One step: MCP connector plus skills

```bash
invd agent-setup --claude --local          # ./.mcp.json + .claude/skills
invd agent-setup --codex --global          # ~/.codex/config.toml [mcp_servers] + skills
invd agent-setup --all --global --dry-run  # show what would be written
```

`agent-setup` adds the Invinite MCP connector (`https://api.data.invinite.com/mcp`) to Claude Code (`.mcp.json` or
`~/.claude.json`) or Codex (`config.toml [mcp_servers.<name>]`) and installs the plugin's skills (the same files as
`invd plugin install` for that runtime). The connector signs in with OAuth on first use (a Client ID Metadata Document or
Dynamic Client Registration, and PKCE; no key is written). MCP calls are billed to the account of the OAuth sign-in, CLI calls to the account of
the key.

### The plugin

```bash
invd plugin install                      # interactive: runtime and scope
invd plugin install --claude --global
invd plugin install --codex --global
invd plugin install --opencode --local
invd plugin install --copilot --local
invd plugin install --all --global
invd plugin uninstall --all --global
```

Re-run the install to update. The plugin bundles three skills and the data agent:

- `alert-setup` and `analyze-filing`: a pinned copy of the skills the Data API's MCP server serves (written in
  MCP tool terms); a host that loads skills from the connector offers the same ones.
- `invinite-data-cli`: the CLI skill — the MCP ↔ CLI mapping, every data family the MCP server does not serve, grammar,
  output flags, exit codes and `references/commands.md` (one example per command).
- `agents/invinite-data.md`: a data-retrieval agent that runs `invd` (Claude Code, OpenCode).

| Runtime | Installs |
|---|---|
| Claude Code | `skills/<name>/…` for all three skills (with `references/`), `agents/invinite-data.md` |
| Codex | `skills/<name>/…` for all three skills (as shipped; the CLI skill without `allowed-tools`) |
| Copilot | `skills/<name>/…` for all three skills (as shipped; the CLI skill without `allowed-tools`) |
| OpenCode (global only) | `command/invinite-data-cli.md` (the CLI skill with the command reference appended: a command file cannot carry `references/`), `agents/invinite-data.md`; `alert-setup` and `analyze-filing` are not installed there |

`install` and `uninstall` also remove what plugin 0.21.0 and earlier wrote and this version no longer ships:
`commands/financial-research.md` and `commands/analyze-earnings-call.md` (Claude Code),
`skills/invinite-financial-research/SKILL.md` and `skills/invinite-analyze-earnings-call/SKILL.md` (Codex, Copilot).
They also remove the seven skills retired in plugin 0.69.0 (of the eight, `alert-setup` ships again since 0.71.0), each only when its `SKILL.md` still ends with the footer of
the installed copy, so a skill of your own with the same name stays. The same holds for `analyze-earnings-call`, retired
in plugin 0.72.0 (in OpenCode: `command/analyze-earnings-call.md`).

`claude-plugin/` is the single source of these files. In this repository the skill folders under `.claude/skills/` are
symlinks into `claude-plugin/skills/`, and `.codex/skills/`, `.cursor/skills/` and `.agent/skills/` link to those; the
agent links the same way (`.codex/agents/invinite-data.toml` wraps it for Codex). The Claude plugin directory
(`claude --plugin-dir /path/to/invinite-data-cli/claude-plugin`) carries the same skills and agent, and its `.mcp.json`
connects the MCP server. Ask for a workflow in your own words ("alert me when NVDA files an 8-K", "what are the new
risk factors in Apple's 10-K") and the matching skill loads; in Claude Code it can
also be called by name (`/analyze-filing AAPL` after `invd plugin install`,
`/invinite-financial-data:analyze-filing AAPL` from the plugin directory).

### Shell completion

```bash
eval "$(invd completion zsh)"
invd completion bash > ~/.local/share/bash-completion/completions/invd
invd completion fish > ~/.config/fish/completions/invd.fish
```

Completion covers commands, flags, and the `/v1` paths after `invd api`.

## Errors and exit codes

An error prints a few short lines on stderr: what failed (with the problem `code`), what to do (an `invd` command
where invd knows one, else the API's `remedy`), and the request id with the docs link. No HTTP status number. Under
`--json` / `--jsonl` the same error is also on stdout for scripts ([For scripts and agents](#for-scripts-and-agents)).

```
$ invd filings get 0000320193-26-999999
✗ No such filing.  (not_found)
  Check the id, or list the collection to find a valid one.
  req_01JC…  ·  https://data.invinite.com/docs/errors#not_found
$ echo $?
3
$ invd filings AAPL --limit 500
✗ --limit expects an integer from 1 to 200 (got "500")
  Pass --limit as an integer from 1 to 200.
$ echo $?
2
```

The exit codes are the same in `invd` and the Web CLI `inv`:

| Code | Meaning |
|---|---|
| 0 | ok |
| 1 | refused or failed (any other problem `code`, a rate limit, a network error, a timeout) |
| 2 | usage: a bad flag or argument, the API's `invalid_parameter` / `unknown_parameter` / `cursor_mismatch`, or a question nobody can answer (`--no-input`, a pipe) or that was answered with no |
| 3 | not found: `not_found`, `not_covered`, a 404 |
| 4 | auth required: no key, 401, `unauthorized` / `forbidden` |
| 5 | integrity: a download's checksum or size does not match |
| 6 | credits exhausted or plan required: 402, `plan_required`, `insufficient_credits`, `free_ip_credits_exhausted` |
| 7 | partial: an `--all` cut short by a failure or by `--max-pages` (resume with the printed `--cursor`), a batch in which only some items were refused, a short download, or a reader that closed the pipe |
| 130 / 143 | interrupted (Ctrl-C / SIGTERM); an `--all` walk prints its resume cursor first |

## Changes in 8.0

8.0 follows Data API 7.0 (instruments and funds). Breaking: four command groups are gone, without aliases (an unknown
command error names the replacement), and the symbol commands take `--symbol` / a symbol positional instead of
`--company`.

| 7.x | 8.0 |
|---|---|
| `holdings <company>` | `invd holders <symbol> --source 13f` (one symbol; a stock or a fund) |
| `holdings --filer <cik>` | `invd filers holdings <cik>` |
| `holdings changes <company>` | `invd holders changes <symbol>`; one manager: `invd filers holding-changes <cik>` |
| `fund-holdings <company>` | `invd holders <symbol> --source nport` |
| `fund-holdings --filer <cik> --series <S…>` | `invd funds holdings <fund>` (ticker or fund key; listed funds only) |
| `etf-holdings <etf>` | `invd funds holdings <fund>` |
| `etf-holdings --company <ticker>` | `invd holders <symbol> --source issuer_file` |
| `etf-weights <etf>` | `invd funds weights <fund>` |
| `companies dividends <company>` | `invd dividends <symbol>` (any instrument) |
| `companies splits <company>` | `invd splits <symbol>` |
| `filings <company>`, `search filings --company` | `invd filings <symbol>`, `invd search filings --symbol` |
| `companies list` / `get` of an ETF or a closed-end fund | `invd funds list` / `invd funds get` (`invd companies` lists operating companies only) |
| — | new: `invd instruments list` / `get` (what a ticker is: `stock`, `etf`, `closed_end_fund`, `etn`, and the datasets served for it) |

Output: holder rows are one shape for every source (`holder.name`, `holder.cik`, `source`, `shares`, `value_usd`,
`weight_pct`, `as_of`); `invd holders` without `--source` prints each source's rows one after another and never sums
them (`--json`: `meta.sections` has each source's state, as-of date and total). The stderr header of `invd funds
holdings` / `weights` names the source (issuer file or N-PORT report), its as-of date and the reason of an empty
answer. A command that takes one value (`holders`, a member id) refuses a second word instead of ignoring it.

## Changes in 7.5.0

7.5.0 follows Data API 6.5 (end users). New commands, no change to an existing one or to the exit codes:

- `invd alert-users` with `list`, `get`, `update`, `batch`, `pause`, `resume`, `delete`: per-user limits (`--max-active-alerts`,
  `--max-script-alerts`, `--max-fires-per-day`), usage and effective limits, pause / resume, erasure (`delete` asks
  first).
- `invd me alert-user-defaults-get` / `invd me alert-user-defaults-update`: the account defaults every end user without its own
  value gets.
- `invd alerts create --validate-only`: every check of a create, nothing written.

## Changes in 7.4.0

7.4.0 follows Data API 6.4 (script chains, weekly / monthly bars, commodities, pre-close evaluation). No command or
exit code changes; the new condition fields are nested objects, sent with `--body` / `--body-file`:

- `script` alerts take `series_inputs` + `nodes`: a script's `input.externalSeries` inputs read a bar field (`ohlc`),
  a built-in indicator series (`builtin_indicator`) or another script's plot (`script_output` of a producer in
  `nodes`); producers run on the alert's symbol, interval and bars, in plan order, every bar.
- `script` / `indicator` take `evaluation: {"kind": "pre_close", "offset_minutes": 1–720, "exchange"?}`: the forming
  bar is evaluated that many minutes before the US session close (16:00 New York, a half day's early close, never on
  a weekend or holiday) and only that evaluation delivers; `exchange` is required for crypto and commodities.
- `--interval` accepts `1w` / `1mo` for `script` and `indicator`, and `1m`…`30m` for `volume_spike` (every closed bar);
  `--asset-class commodity` (`XAUUSD` / `XAGUSD`) for the price types, `script` and `indicator`; `--cooldown-seconds`
  up to 366 days, `--cooldown-bars` up to 1,000,000.

## Upgrading from 6.x

7.0 follows the Data API's alerts release: the `webhooks` group is gone with `/v1/webhooks`. Its replacement is
`invd alerts` (alert rules), `invd webhooks` (the webhook endpoints alert events are delivered to, each with its own
signing secret) and `invd alert-events` (the event log; `invd alert-events tail` follows it live). Every other command,
flag and output is unchanged.

## Upgrading from 5.x

6.0 keeps every 5.x command, flag and output. Breaking: exit codes (partial 3 → 7, not found 1 → 3, Ctrl-C 130
everywhere); the error print (three lines, no HTTP status); the config file moves from `~/.config/invd/config.toml` to
`~/.config/invinite/invd.toml` (carried over once on first run); confirmations of `invd auth`, `invd config set` /
`unset`, `invd plugin` and `invd agent-setup` go to stderr, and `plugin install` / `uninstall` and `agent-setup` take
`--no-input`.

## Upgrading from 4.x

5.0 keeps every 4.x command, flag, output and exit code; only the request paths moved from `/v2/...` to `/v1/...`
(the API's 2026-11-11 cut-over; `/v2/*` answers 404 since, so 4.x no longer works). `invd api` paths are `/v1/...`
now. Upgrade = install 5.0.

## Upgrading from 3.x

4.0 replaced the old v1 command tree with the noun-verb grammar (5.0 keeps it). No 3.x spelling is kept as an alias.

| 3.x | 4.0 |
|---|---|
| `login` / `logout` | `invd auth login` / `invd auth logout` |
| `config set-key` | `invd auth login --with-token` |
| `config set-url <url>` | `invd config set base_url <url>` |
| `company search\|details\|dividends\|…` | `invd companies list\|get\|fiscal-periods`, `invd dividends`, `invd splits` |
| the 24 `financials <statement>[-detailed\|-presentation]`, `as-reported-*`, `snapshot` subcommands | `invd financials <company…> --basis … --view … --statement …` (several companies + one fiscal period = the old snapshot) |
| `metadata metrics` / `metadata section-ids` | `invd catalog metrics` / `invd catalog sections` |
| `earnings events\|transcript\|qa\|press-release\|…` | `invd events list\|transcript\|transcript-text\|qa\|press-release\|slides\|audio\|…` |
| `earnings extractions --kind guidance\|kpi` | `invd guidance list` / `invd guidance kpis` |
| `earnings` downloads (`--output <file>`) | `--save <file>` |
| `news get --pdf-out <file>` | `invd news get <id> --save <file>` |
| `sec filings\|filing\|document\|sections\|search` | `invd filings list\|get`, `invd documents get\|sections`, `invd search filings` |
| `ownership …` | `invd holders list\|changes` |
| `usage` | `invd me usage` |
| `ws listen` (WebSocket stream) | no CLI command in 4.0; use the API's `/v1/stream` |
| `-i, --identifier AAPL` | the positional company: `invd filings AAPL` |
| `--offset <n>` | `--cursor <next_cursor>` |
| `INVINITE_DATA_API_KEY` | still read; `INVD_API_KEY` takes precedence |

### Older majors

invd 3.x (the old v1 API) and 4.x (the `/v2` paths) call routes that were deleted on 2026-11-11; neither works
against the live API any more. Install 8.x.

## Development

```bash
pnpm dev -- companies get AAPL --dry-run   # run from source
pnpm build
pnpm test
pnpm lint
```

Plain commands are generated from the API's OpenAPI spec; see `CLAUDE.md` for the chain.

## License

ISC
