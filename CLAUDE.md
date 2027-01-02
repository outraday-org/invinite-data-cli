# invinite-data-cli (`invd`)

CLI **23.5.0 / plugin 0.74.6** adopt the Data API **22.7.0** contract (tag `deploy/22.7.0`, additive; skills pinned there): with `--json`, a search hit of `invd instruments list --q` and `invd companies list --q` names in `matched_former` the former name it was found by, and a resolved alert subject names the listed company that goes on for an old CIK (`successor`). The tables are unchanged.

CLI **23.4.0 / plugin 0.74.5** adopt the Data API **22.6.1** contract (tag `deploy/22.6.1`; skills pinned there): a search (`--q`) finds a company by its everyday, former or brand name and lists the best match first. 13F holdings answers carry `meta.cover` (what the cover page states). Guidance for earnings per share whose call names no kind reads "EPS (basis not stated)", not GAAP.

CLI **23.3.0 / plugin 0.74.4** adopt the Data API **22.5.0** contract (tag `deploy/22.5.0`, additive; skills pinned there): a trade that several insiders report counts once. `invd insider-trades summary` ends with lines over all persons (`totals`), and every insider trade row has `trade_id`: rows with the same value are one trade.

CLI **23.2.0 / plugin 0.74.3** adopt the Data API **22.4.0** contract (tag `deploy/22.4.0`, additive; skills pinned there): every insider trade row has `share_class`. `invd insider-trades` and `invd insider-trades summary` show it as a column: never add shares of different classes. An option, warrant or convertible has none (`not shares` in the summary).

CLI **23.1.0 / plugin 0.74.2** adopt the Data API **22.3.0** contract (tag `deploy/22.3.0-mcp-5.3.1`, additive; skills pinned there): `invd screen --companies NVDA,AMD` screens only the named companies and the answer names those that are left out; each screen field says whether a past day is offered (`past_day`). Examples corrected: news dates are date-times, document blocks are `b00012-b00040`.

CLI **23.0.2 / plugin 0.74.1** adopt the Data API **22.2.0** contract (tag `deploy/22.2.0`, additive; skills pinned there): a past-day screen or matrix says in `meta.coverage.left_out` how many companies it leaves out and why.

CLI **23.0.1** adopts the Data API **22.1.1** contract (tag `deploy/22.1.1`, additive): `events list --date-kind estimated` lists expected days of the next call, and paid plans have no daily limit on files and no limit on the WebSocket.

CLI **23.0.0 / plugin 0.74.0** adopt the breaking Data API **22.0.0** contract (tag `deploy/22.0.0`; skills pinned there): removed fields, `--kind` replaces `--side` on insider trades, filing documents are read by accession and file name.

CLI **22.6.0 / plugin 0.73.0** (invinite `tasks-julian/todo-0/trading-chart-program/alert-history-hold/` task 4) adopt the Data API
**21.7.1** contract (tag `deploy/4.5.0` of invinite-data-api, `c145e136`, spec SHA-256 `5abad6b9…`; skills pinned there), 190 operations.
- `Alert.hold`: `src/output/alert-hold.ts` prints one stderr note (table / plain only) for `alerts get / create / update / resume`, and
  one count line for `alerts list` (`--all`: over every page, at the end). Only an `active` alert counts as held (the value is old on any other
  status), an unknown `reason` is printed as it came, and `null` prints nothing: it never means "enough history".
- `insider-trades summary` (`getInsiderTradeSummary`, 21.6.0): the contract's columns name fields of `persons[]`, so the human table is
  `src/output/insider-summary.ts` (one line per person and code); machine output is the contract object.

CLI **22.5.3** adopts the Data API **21.5.1** contract (tag `deploy/4.3.0` of invinite-data-api, spec SHA-256 `28f3e43e…`,
producer revision `f2197760`): one description only (a proven resale by a listed company is no entry of the IPO
list), no command or flag changed; plugin 0.72.0 and the skills pin are unchanged.

CLI **22.5.2 / plugin 0.72.0** follow Data MCP server 4.2.3: skills pinned to `deploy/4.2.3` (`22c31692`), where
`analyze-earnings-call` is gone (owner decision 24 of backend `tasks/lean-mcp-and-api-answers/`); it is in
`RETIRED_SKILLS`, its OpenCode command in `RETIRED_OPENCODE_COMMAND`. No command or flag changed.

CLI **22.5.1 / plugin 0.71.1** correct the CLI skill's bulk line (`export_dataset` is in the MCP from 4.3.0 on, not in 4.0 to 4.2).
22.5.1 also adopts the Data API **21.5.0** contract (tag `deploy/4.2.3` of invinite-data-api, spec SHA-256 `3ae894aa…`,
producer revision `c6da9315`; backend `tasks/one-row-per-ipo/` task 4): descriptions only (one entry per IPO, ids of merged
entries keep answering, the filing search's `matches.cap`), no command or flag changed. The skills pin is unchanged.

CLI **22.5.0 / plugin 0.71.0** follow Data MCP server 4.2.0 (19 data tools and 4 alert tools; skills `alert-setup`,
`analyze-earnings-call`, `analyze-filing`; `alert-setup` left `RETIRED_SKILLS`) and the Data API contract of that release.

CLI **22.4.0 / plugin 0.70.0** follow Data MCP server 4.1.1 (thirteen tools, two skills unchanged) and the Data API
contract of that release.

CLI **22.3.1 / plugin 0.69.0** (22.3.0 = the same without the 21.4.0 contract) follow Data MCP server 4.0.0 (backend `tasks/lean-mcp-and-api-answers/`): the server has
seven read-only tools and two skills, so the plugin ships `analyze-earnings-call`, `analyze-filing` and `invinite-data-cli`;
everything else is CLI only. **22.3.1** adopts the Data API 21.4.0 contract (commit `5d21d170`, OpenAPI `16604978…`). `invd plugin install` / `uninstall` remove the eight retired skills
(`plugin.ts::RETIRED_SKILLS`). No command or flag changed.

CLI **22.2.1 / plugin 0.68.0** (backend `tasks/data-mcp-optimisation/` task 5) carry the skills of Data MCP server 3.9.0 and the Data API
contract of commit `07af2ed5` (OpenAPI `f214a8f4…`: the search descriptions name a search that ran out of time). No command or flag changed,
189 operations. Plugin 0.67.0 was named for CLI 22.0.0 but never written into `plugin.json`, so the number is skipped.

**Call & filing discovery (CLI `22.2.0`, published 2026-12-29; backend `tasks/X-2-call-filing-discovery/` task 10):**
The local OpenAPI (`a7a08af9…`) and owner contract (`9ffa678f…`) are paired but predate the redacted API `data-sdk-v21.2.0` export (`2689b001…`). Refresh both from the same producer revision and re-export before claiming release parity.
- 189 manifest operations across 38 groups (+3 `Discovery` commands: `invd discovery transcripts`, `invd discovery filings`,
  `invd discovery evidence`, plus additive opt-in browse flags `invd filings list --merge` and `invd events list --call-at-*` /
  `--transcript-published-at-*`; zero hand-written commands, zero new `meta.reason` labels).
- `src/output/render.ts::humanText` unwraps `body.data` for default `keyValue` / `plain` display when an object envelope
  (`{ data, meta }`, `getDiscoveryEvidence`) declares default `columns` on `data.*`, while keeping `--json`, `--json <fields>`,
  `--fields`, `--jq`, and CSV on the exact `{ data, meta }` contract envelope.
- `reference/data-cli-reference.snapshot.json` and `claude-plugin/skills/invinite-data-cli/references/commands.md` are regenerated
  and checked. For a new owner revision, run
  `pnpm skills:import -- --from ../invinite-data-api --rev <committed-api-sha> && pnpm skills:import:check`, commit plugin inputs
  in this repo, then run `pnpm reference:export && pnpm reference:check`.

CLI **22.0.0 / plugin 0.67.0** adopt bulk metrics exports, all-plan bulk data access, and whole-universe Screen walking
(backend `tasks/old/X-2-bulk-metrics-export/` task 13):
- `scripts/build-cli-manifest.ts` and `src/spec-manifest.ts` / `src/spec-body.ts` extend `bodyVariants` beyond `type.enum`
  to support `dataset.enum` and nested sub-variants (`update_of` on `metrics`), rejecting cross-dataset flags and invalid
  per-dataset formats locally with exit 2.
- `src/bulk-update.ts` implements Sidecar v1 (`<file>.invd.json`, shared with the Python and TypeScript SDKs via
  `reference/metrics-sidecar.schema.json`), exclusive path lock + recoverable journal (`withPathLock`, `recoverTransaction`,
  `commitStaged`), generic `update_key` CSV/CSV_GZ merge tested against the shared `reference/metrics-roundtrip.fixture.json`
  vector, Parquet refusal with the DuckDB statement, checksum verification + `--force` rebuild, zero-row (`Already current. 0 credits.`),
  and free removal-only updates.
- `invd bulk export`: `--out` / `--save` imply `--wait`; `pollDelayMs` (`src/job-wait.ts`) starts at 2 s (backing off to 60 s);
  uses immediate `download` from the create response when present; deterministic `Idempotency-Key` bound to `update_of` for updates;
  carries `max_credits` through polling; reports actual `X-Credits-Charged` headers; hides nested `download.url` in every format;
  402 exits 6 naming `credits_required` and `export_id`; `REASON_LABELS` adds `history_incomplete` and `too_large`.
- `invd screen` / `invd screen list`: allows omitting both `filters` and `where` when `--columns` (1–30) is given; unsorted
  latest whole-universe `--all` walks default to `sort: "cik"`, `consistency: "relaxed"`, and `limit: 200`, confirm before
  cumulative spend exceeds 50 credits unless `--yes` (refusing non-interactive overrun), and print page count and actual credits to stderr.

CLI **21.7.0 / plugin 0.66.0** adopt the raw XBRL facts and notes Data API contract (backend `tasks/X-2-raw-xbrl-facts-and-notes/` task 10):
six new generated commands — the `xbrl` group (`xbrl concepts`, `xbrl facts`, `xbrl notes`, `xbrl note`, `xbrl note-diff`) and
`catalog note-topics` — plus six new filter flags (`--axis`, `--member`, `--period-end-gte`, `--period-end-lte`, `--dimensions`,
`--is-custom` / `--no-is-custom`) on `filings facts` and `filings notes`; 186 operations. `listXbrlConcepts`, `listXbrlFacts`, and
`listNotes` are in `SINGLE_SUBJECT` (ONE company positional). `getNoteDiff` renders `changes[]` as a table / plain TSV in human mode
(`ShapeInfo.noteDiff` in `src/output/render.ts`) while keeping `--json` / `--jq` / `--fields` / CSV as the raw contract object.

CLI **21.6.0 / plugin 0.65.0** adopt the Data API 20.8.0 contract (backend `tasks/X-1-market-fields-one-source/` task 6): texts only, no command or
flag changed, 180 operations. Eleven technical Screen keys (`market_rsi_14d`, `market_beta_252d`, `market_all_time_high`, …) are ordinary numeric catalog keys, so
older CLI versions take them too; the vendored `invinite-financial-data` skill names the groups and the unit `number`.

CLI **21.5.0 / plugin 0.64.0** adopt the Data API 20.7.0 contract (backend `tasks/1-call-outline/` task 7): `TranscriptTurn.paragraph_offsets`
(Unicode code points; absent = one paragraph). `events transcript` has a human view on a terminal for the first time:
`src/output/transcript.ts` through `ShapeInfo.transcript`, `table` format only. A pipe (`plain`) stays the indented JSON on purpose, as do
`--json` / `--jq` / `--fields`. No command or flag changed, 180 operations.

CLI **21.4.0 / plugin 0.63.0** adopt the Data API 20.6.0 contract (backend `tasks/1-call-outline/` task 4): one new command,
`invd events outline` (`getEventOutline`), 180 operations; the column `question_title` of `events qa` comes from the contract. The human view is
`src/output/outline.ts` through `ShapeInfo.outline`: two tables on a terminal, one line per entry in a pipe, the note that titles are no quotes on
stderr. `--json` / `--jq` / `--fields` stay the contract object. `dividends list` gains the last column `currency` from the contract (Data API 20.5.0).

CLI **21.3.0 / plugin 0.62.0** (never published: its changes ship in 21.4.0 / 0.63.0; backend `tasks/old/X-live-filing-speed/` task 6) adopt the Data API 20.4.0 contract:
one generated flag, `--financials-stage` on `alerts create|update`, no CLI code; 179 operations.

CLI **21.2.0 / plugin 0.61.0** adopt the Data API 20.3.0 contract (tag `data-sdk-v20.3.0` at `0e837469`; skills pinned at `98b95a59`, the
texts of MCP server 3.2.0). Additive: `deck.bytes` (so `events slides` takes `--save`), `documents[].bytes`, `searchInvestorDocuments` `company` is one company. No
existing command or flag changed, 179 operations.

CLI **21.1.0 / plugin 0.60.0** adopt the Data API 20.2.0 contract (tag `data-sdk-v20.2.0` at `d61e3f7f`; skills pinned there, the
texts of MCP server 3.1.0). Additive: two reasons of `IpoFinancials` coverage (`REASON_LABELS`), the right text of
`search filings --item`. No command or flag changed, 179 operations.

CLI **21.0.0 / plugin 0.59.0** (published 2026-12-24, tag `v21.0.0`; backend `tasks/X-4-api-cli-alignment/` task 7) adopt the API
reference of commit `d4f043e916a3528de7a18b4b6c73d2228379199a` (typed problems: `action`, `errors[]` with reason / expected /
suggestion; the skills pinned there use `prepare_change` / `apply_change` and `call_api operation_id=`). Breaking: the output
channel, `--yes`, `--json --all`, page and time limits; the README's "Changes in 21.0.0" has every change with before / after
lines, "Output, errors, exit codes" below the rules. The three change-approval operations carry `x-cli.exclude`: no command, 179
operations as before. The package version is independent of the SDK's (20.1.0).

CLI **20.0.1 / plugin 0.58.1** (mixed-period screening; 20.0.0 / 0.58.0 published 2026-12-22 from `7a5cbcf` without it):
- **Mixed-period Screen & Matrix** (Task 6 candidate): adopts Task 5 Data API bundle (`openapi.json` SHA-256 `52cc38ec…`,
  `api-contract.json` fingerprint `a739fd9b…`). `scripts/build-cli-manifest.ts` and `src/spec-manifest.ts` retain
  `--columns` (`screen-columns`) and `--sort` (`screen-sort`) across the widened `ScreenColumnPin` / `ScreenSortSpec`
  `oneOf` schemas while preserving `x-cli-screen-identity`. `src/screen-filter.ts` parses terminal `@annual`/`@quarterly`/`@ttm`
  pins on period-bearing metrics in `--filter` (preserving `:yoy`/`:qoq`/`:5y` suffixes and typed text values with `:` or `@`),
  lowers pinned `--columns` and `--sort` to POST objects (`{ field, basis }`, `{ field, basis, direction }`) while keeping
  plain flags as strings, bypasses lossy `splitList`, validates final merged and raw-only `POST /v1/screen` bodies
  (`src/spec-body.ts`) and `GET /v1/metrics/matrix` CSV queries (`src/spec-commands.ts`) locally before dispatch (counts,
  enum syntax, identity/`cik` pin refusals, and duplicate effective `(field, basis)` projections on mixed requests while
  preserving plain compatibility). `src/output/screen-matrix.ts` (via `ShapeInfo.screenMatrix` in `src/output/render.ts`)
  renders mixed human tables with ordered selectors, nullable per-basis `period_ends` (`annual_end`, `quarterly_end`,
  `ttm_end`), retained `0` vs missing, and per-key `value_flags` (on the cell in the table; `--plain` keeps every metric cell
  exact and lists them in a constant trailing `value_flags` column), while preserving unpinned output, JSON/JSONL/CSV, and
  explicit `--fields`/`--json <fields>`/`--jq` projections. `reference/data-cli-reference.snapshot.json` is exported and
  checked; the Task 4 skills import landed in `c67b02c` and `reference/data-plugin-identity.snapshot.json` in `7a6e43b`.
- **Task 50–51 candidate** (already on `main`): all six `invd financials` variants accept `--reported-only` while `--display-sign` stays `--basis as-reported` only;
`helpFooter` covers all variants; `CSV_SCHEMA_OPERATIONS` in `src/spec-commands.ts` fixes CSV headers to `operation.fields`
for financial and metric lists so late page-2 fields (`reason_codes`, `unavailable`, `calculations`) are never dropped;
`cagrTable` (`src/output/cagr.ts`) preserves `quality` (`reported|calculated|estimated|null`, never classifying `null` as
`reported`), marks estimated numeric CAGRs with `≈`, and retains `reason_codes` in both column and explanation.
Task 51 applied verified unused versions (`20.0.0` / `0.58.0`), updated `claude-plugin/skills/invinite-data-cli/SKILL.md`
and `README.md` (Standardized `--reported-only`, canonical proof/quality, offering / 6-K / 20-F examples), regenerated
`claude-plugin/skills/invinite-data-cli/references/commands.md` (`pnpm skill:commands`), exported
`reference/data-cli-reference.snapshot.json` (SHA-256 `0f3d8666…`), and verified the packed `20.0.0` tarball
(`/tmp/invinite-cli-candidate-20.0.0/invinite-org-invinite-data-cli-20.0.0.tgz`, SHA-256 `9a77489f…`) in an isolated
clean install. Lead commit-gated finalization before Task 61: commit `../invinite-data-api` (Task 39 skills), run
`pnpm skills:import -- --from ../invinite-data-api --rev <committed-api-sha>`, commit plugin source in this repo, then
run `pnpm reference:export && pnpm reference:check`.

CLI **19.7.0 / plugin 0.56.0** (source update, not yet published; backend `tasks/2-politician-trades-and-insider-portfolios/`
task 7) adopt the Data API 19.7.0 contract (the version is the lead's to confirm at publish): tag `Politicians` (group
`politicians`: `list`, `get`, `trades`, `portfolio`, `performance`) and five new `insider-trades` actions (`insiders`,
`insider`, `portfolio`, `changes`, `performance`), 179 operations. Rendering: `src/output/portfolio.ts` (positions with
weight bars, change rows one per position, the stderr notes with the estimate label) through `ShapeInfo.portfolio`;
`ambiguous_name` (409, `candidates`) exits 2 and prints the candidates (`src/shared/errors.ts`); examples
`peopleHelp` in `src/examples.ts`. The return columns of the trade tables come from the contract's `x-cli.columns`
(not extended here; `--json` shows `returns_after`). No `meta.reason` is new, so `REASON_LABELS` is unchanged.

CLI **19.5.0 / plugin 0.55.0** (published 2026-12-18, tag `v19.5.0`) adopt the Data API 19.5.0 contract
(backend `tasks/2-screener-company-fields/` task 4; API commit `3fde468b`, Fly v307, SDK 19.5.0 published; bundle producer
revision `794cf363`, spec SHA-256 `ea1368ca…`; skills pinned to `3fde468b`). `invd screen --filter` is typed from the
contract: the API's `x-cli-screen-identity` table (field, `value_type` text|boolean|date, operators) rides on the
`filters` array into the manifest body field (`identity`, `scripts/build-cli-manifest.ts`, `src/spec-manifest.ts`) and
`parseScreenFilter(input, identity)` (`src/screen-filter.ts`, called from `src/spec-body.ts`) parses text, `true|false`,
ISO dates and `sic:between:3570,3579`; there is no identity list in the CLI. A key outside the table is a catalog metric
and stays numeric, so new catalog keys need no CLI release; old filter strings produce byte-identical bodies. The
builder fails when the table is missing. Published as for 19.4.0: version bump commit, `pnpm publish --access public`, tag, then the reference record commit.
Unreleased after 19.5.0 (message only, no publish): the `--filter ... between` whole-number error now names the field it applies to instead of the text-field/SIC wording; goes out with the next release. (The `--wait` default Idempotency-Key, FU3357, and `tests/unit/commands/bulk.test.ts` shipped in 19.4.0, see below, not in 19.5.0.)

CLI **19.4.0 / plugin 0.54.0** (published 2026-12-18, tag `v19.4.0`) adopt the Data API 19.4.0 contract (tag `data-sdk-v19.4.0` at `8574e7a9`; bundle
producer revision `7199d574`, spec SHA-256 `42c071a0…`; skills pinned to `8574e7a9`; invinite-data-api
`tasks/alerts-latency/` task 10). Additive, descriptions only: `price` / `price_move` alerts in `every_time` mode
default to a 60 s `cooldown_seconds` and a `cross_back` re-arm at 0.1 % (`--cooldown-seconds 0` / `--rearm auto` opt
out), shown in `invd alerts create|update --help`; the vendored `alert-setup` skill and alerts reference say the same.
No command or flag changed (the `structure` column of `funds list` now comes from the contract). Also ships FU3357
(the `--wait` bulk export default Idempotency-Key).

The preceding CLI **19.3.0 / plugin 0.53.0** (published 2026-12-17, tag `v19.3.0`) adopt the Data API 19.3.0 contract (tag
`data-sdk-v19.3.0` at `681fdc27`; skills pinned there; backend `tasks/screener-valuation-parity/` task 8). Additive:
every `RatioPeriod` may carry `unavailable: {metric_id: {reason, category}}` for a ratio that is not meaningful
(`negative_earnings` …); no flag, no CLI code (JSON output carries it). The vendored `invinite-financial-data`
financials reference explains the reasons. Also ships the unreleased fixes since 19.1.1 (FU2870, FU3293, FU2705).

The preceding CLI **19.1.1 / plugin 0.52.1**, published 2026-12-12, deliver the task 8 guidance clarification
(backend `tasks/old/X-statement-sankey/`; tag `v19.1.1`, merge `8e24ab3d11d00e774a9fb74ca06415a1b82b7eb8`).
The API producer is `1ef6e15ae775ad830561edb8434bf1b64ad80a22`, spec SHA-256
`0eff60df5ba4b5e99a74999f462e343575bc752ac54b6eee6cee85d409723355`.
The immutable plugin source/download is `7dafb7a530c30a3f6a08c72987e1b286c5201e0f`; CLI references were exported at
`81eca99e61eb18bd93cf839c1c486378d652bd61`. Registry bytes and a fresh isolated install were verified.
This guidance/reference update changes no command, parser or financial rendering behavior.

The preceding **19.1.0 / plugin 0.52.0 source update** (task 7), superseded by the published 19.1.1 / 0.52.1 pair,
adopted the Data API 19.1.0 contract (tag `data-sdk-v19.1.0` at `0b765e22`, Fly v289; bundle producer revision `6b31c608`, spec SHA-256 `06c2ea13…`;
skills pinned to `0b765e22`). Additive: the optional `fiscal_quarter` (1-4) on `listSegments` / `listSegmentsDetailed`
(only with `fiscal_year.gte` = `fiscal_year.lte` and `period` quarterly / ytd / ttm, else 400) → the generated
`--fiscal-quarter` flag on `segments list|list-detailed`; no CLI code. Plugin 0.52.0 carries the vendored
`invinite-financial-data` financials reference (quarter filter, as-reported `currency` sentence).

CLI 19.0.0 / plugin 0.51.0 (backend `tasks/1-sec-api-gap-build/` task 7; published 2026-12-11, tag `v19.0.0`) adopt the
Data API 19.0.0 contract (tag `data-sdk-v19.0.0` at `c9e2d101`; bundle producer revision `4e430ad3`, spec SHA-256
`2c03ac74…`; skills pinned to `c9e2d101`). Breaking: `Holder` is a union discriminated by `source` (`13f` / `nport` /
`issuer_file` positions, the slim `13dg` 5 % holder row). `ROW_UNION_FIELDS` in the manifest builder lists every
branch's field for `listHolders` (as for insider positions); `holdersColumns` in `src/spec-commands.ts` gives `--source
13dg` its own table and the overview a `percent_of_class` column. The holders `--source` list in `invd --help`
(`TOP_COMMANDS`) is read from the manifest. Market-wide `ownership beneficial` / `sale-notices` (no subject = a filed
window of ≤ 7 days) need no CLI code (the positional was already optional); a partial 13D / 13G or Form 144 scope
prints `Complete from: <meta.coverage_start>` (also the overview's 13dg section). `instruments list --cusip|--isin`
and `search filings --exhibit-type` are generated flags.

CLI 18.6.0 / plugin 0.50.0 (backend `tasks/old/X-statement-sankey/` task 3; published 2026-12-11, tag `v18.6.0`) adopts the Data API
18.6.0 contract (tag `data-sdk-v18.6.0` at `e438d7b6`, Fly v285; bundle producer revision `f234fcb7`) (additive: the optional `calculation` on the detailed / presentation financials,
`AsReportedCalculationTerm` / `StandardizedCalculationTerm`): no command, flag or column change (JSON passes the lists
through; table / CSV JSON-stringify nested values). Plugin 0.50.0 carries the vendored `invinite-financial-data` skill's `calculation` paragraph.

CLI 18.5.0 / plugin 0.49.0 (backend `tasks/financialdatasets-parity/9-pre-ipo-automation/` task 5) adopt the Data API
18.5.0 contract, tag `data-sdk-v18.5.0` at `5de95c5159421c0c5e89d8f636252979041f637f` (Fly v283), spec SHA-256
`1f8f28e94ca2745f0579199888b713419db0bbfb9540ae91872297fc124ab10a`; the reference bundle (byte-identical to the candidate
adopted before the release) keeps producer revision `dd1ca305be8fced9dcba779701743ffe0af36297`: `invd ipos financials`
periods may cite `F-1` / `F-1/A` and any ISO 4217 `currency` (no CLI code; JSON passes through); the
`registration_form_not_supported` label names no forms (true while the backend `REGISTRATION_FINANCIALS_F1_ENABLED` is
off).

CLI 18.4.0 / plugin 0.48.0 (backend `tasks/debt-schedules/` task 6) adopt the Data API 18.4.0 contract, tag
`data-sdk-v18.4.0` at `530feb2d0d2f02df0d8ebc30e22497cc347276d5`, spec SHA-256
`97ed31ad1898af1dc65079502be57ef27fd7e4fbad32b0c9ef19aa2fa3bfaca9`; the reference bundle and the skills pin are API
main `dd1ca305be8fced9dcba779701743ffe0af36297` (same spec, bundle producer revision
`2637384fa3da8399beab5e004c2c398fdca1d94f`): `invd financials debt-schedules <company>` (`listDebtSchedules`, ONE company: `SINGLE_SUBJECT`) and
the six debt maturity screen fields (no CLI code). Its human table is one line per printed bucket
(`src/output/debt-schedules.ts`; JSON / CSV / `--jq` / `--fields` stay the raw rows). It is the first subcommand beside
a selector: `registerSpecCommands` registers a selector group's non-selector operations as its subcommands, the
reference export and the roster / doc tests count a group that takes arguments as a command of its own.

CLI 18.3.0 / plugin 0.47.0 (backend `tasks/screener-market-dividend-ownership/` task 5) adopt the Data API 18.3.0
contract, tag `data-sdk-v18.3.0` at `db147bbf8180ed8884e792206aa379d88c2fdaee`, spec SHA-256
`9fbee8f3c0b48e77717564e6322af129ef0dd0de3bbe9d72ac81c4a2ecbfd24c` (bundle producer revision
`92c31d4b508f53ecfe517df50373d26914520e9f`): `invd dividends summary` (`getDividendSummary`) and the valuation /
dividend screen fields. A screen or matrix cursor expires when its rows change (`cursor_mismatch`, restart without
it). The vendored skills and their pin are unchanged.

CLI 18.2.0 / plugin 0.46.0 (not yet published) adopt the Data API 18.2.0 contract, tag `data-sdk-v18.2.0` at
`e53d21d7fe0d2f1164019e6e301d08a1824c3b6c`, spec SHA-256
`694ce2ea7338a15440b912b07a1381cc9454c75549212fdf481de42edcba4fde` (bundle producer revision
`f1d6b6d343e0fa725b43720c67c12b7880b25046`). The skills pin uses the later API commit `8a25862c30390edfb31ef88c9a804f46028687a4` (#178, media-budget skill text;
same contract bundle). No command or flag changed: alerts and
webhooks are open to every paid plan with daily limits (the filing pilot and its `meta.quota` fields are gone), the
stream is open to Pro / Enterprise, and media / Bulk delivery has per-account budgets (429 `rate_limited` +
`Retry-After`), no longer a hold.

CLI 18.1.0 / plugin 0.45.0 (not yet published) adopt the Data API 18.1.0 contract (additive; invinite-data-api #174 at `f59e914a`, producer revision
`845cd74e`, not yet a released tag): point-in-time reads
(`--as-of` / `--filing` on `metrics ratios|growth|cagr` and `segments list|list-detailed`, `--as-of` on `screen`, a
request-body field, and `metrics matrix`) and pre-IPO financial statements (`invd ipos financials <ipo_id>`;
`--statement` is an enum, `--filing` an exact accession, period dates are response fields). All commands and flags are
generated; `src/spec-commands.ts` only words the coverage reasons on stderr. `ipos list|get` keep the optional
`has_financials` (available, absent, unknown) in JSON. A pending / partial 200 stays separate from the 404
`not_covered` / `no_structured_statements` problem and a retryable 503. The vendored skills are unchanged.

CLI 17.0.0 / plugin 0.42.0 (invinite `tasks-julian/todo-0/data-api-free-trial-payg-lite` task 5) adopt the published
Data API/SDK 17.0.0, tag `data-sdk-v17.0.0` at `771ccd5c0f33c7975228a66957a1ae52dfbca093` (API Fly v256), spec SHA-256
`daa8416310fa74310d366d9d98f3e26a8952ea4538f6dac4645e9013d88e4c41` (bundle producer revision
`38563d7b1daddd7da30422dbf1aca132b53d539a`). The skills pin uses the tag commit. 160 operations, no command or `x-tier`
change: FREE is a trial of every operation except live audio, webhooks, the stream and the Enterprise ones (`x-tier` keeps
meaning the lowest PAID plan, so `--help`'s `plan:` stays), `payg` reaches LITE (internal use). Two new problem codes, both
429 with `Retry-After`: `free_ip_rate_limited` (exit 1, no rate-limit exit code exists) and `free_ip_credits_exhausted`
(exit 6; never retried by `--all` / `alert-events tail`, its `Retry-After` is the month end). `apiErrorHint` words both and
names the plan a `plan_required` detail names (`planNamedIn`).

CLI 16.0.0 / plugin 0.41.0 (published 2026-12-04, tag `v16.0.0`; backend `tasks/guidance-product-quality/` task 8) adopt the published Data API/SDK 16.0.0,
tag `data-sdk-v16.0.0` at `825e56413a9f0dbd534d26df30557d781ada32c6` (API Fly v253), spec SHA-256
`319df4c3dec01fa70bbca68b385e56ab8e16d562c21addde2594f203d2caa605` (bundle producer revision
`91aa18b40ee3ae7d4d992e584c8ab88cc45eac32`). The skills pin uses the tag commit. 160 operations (adds `catalog indicators`;
the 15.5 8-K item / Form 4 code catalogs and `--items` on alerts are part of it). BREAKING: the Guidance metric vocabulary
is a clean major: the bare `other` metric is retired (no alias; the error names `other:<slug>` and the current keys) and
`listGuidance` carries `statement_kind`, `qualifier` and producer metadata (`guidanceMetrics`, kept by
`src/spec-manifest.ts`, used by `src/output/guidance.ts` and the `--metric` / `--statement-kind` validation). Human
`invd guidance list` (table and `--plain`) shows an operation-specific Outlook column (point / range / one-sided / numberless
statement / withdrawal, unit, currency, per-share meaning, comparison only when a prior is matched; `new` = no matched
prior); JSON, JSONL, CSV, `--jq` and explicit `--fields` / `--json <fields>` stay the raw contract view.

CLI 15.4.0 / plugin 0.40.0 (backend `tasks/13f-history-and-ranges/` task 4) adopt the 13F period ranges of published
API/SDK 15.4.0, tag `data-sdk-v15.4.0` at `48e0745849f78f05fb026a77e6e0497fec51503b` (API Fly v247; PR #120), spec
SHA-256 `8685b668e77fb23b6647290c8b31ad2e403c8fac760d064b6a63b2815a67ef85` (bundle producer revision
`269021bb0d8f47e665268f4b7ef436e226e1dfe5`). The skills pin uses the tag commit. `--period-end-gte` /
`--period-end-lte` (generated from `period_end.gte` / `.lte`) on `holders` (with `--source 13f`), `holders changes`
(at most one `--filer`), `filers holdings` and `filers holding-changes`: every quarter of the range, newest first, a
row's quarter in `as_of` (changes `as_of` / `prior_as_of`). `periodsNote` (`src/spec-commands.ts`) prints the stderr
`range:` note once per command (also with `--all`; stderr in every output format, like `coverageNote`): the count of quarters / pairs and one line per quarter that is not
complete (`PERIOD_AVAILABILITY_LABELS`, a test reads the `MetaPeriod` / `MetaPeriodPair` enum from `openapi.json`); a
pair with a missing side reads `comparison unavailable`. The API refuses range misuse as 400 `invalid_parameter`
(exit 2).

CLI 15.3.0 / plugin 0.39.0 adopt the Insider Positions API: position list, detail and observation reads, snapshot-pinned pagination, summaries and unresolved issue records.

CLI 15.2.0 / plugin 0.38.0 adopt published API/SDK 15.2.0 (the Screener), tag `data-sdk-v15.2.0` at
`4520d90f196463da38ec7285d02018ab0623f39d` (API Fly v229), spec SHA-256
`0d95fcbf465f5231c3d8c19a43c87283a0aa8fc234926876a4bbe21402113eb2` (bundle producer revision
`3d6a1698fe7179612a7a3d35a083022471a49213`). The skills pin uses the same tag commit. 154 operations, 35 groups: the
new group `screen` (`invd screen`, POST `/v1/screen` `screenCompanies`), `invd metrics matrix` (`listMetricsMatrix`)
and `invd catalog screen-fields` (`listScreenFields`); `catalog` now spans the `Catalog` and `Screen` tags, so it
has a `GROUP_DESCRIPTIONS` line. The API's `x-cli-screen-filter: true` on the request's `filters` array becomes the
repeatable `--filter field:operator[:value]` (`src/screen-filter.ts` parses it; the operator follows the complete
field, suffixes `:yoy` / `:qoq` / `:5y` included; scalar, list, two bounds or no value by operator; malformed input
is a usage error before any request). `tests/unit/commands/screen-entrypoint.test.ts` proves `--all` through
`bin/invd.ts`: the same body on both pages, the cursor in the query.
Published to npm 2026-12-01 at 10:01:46 UTC (merge commit of #29, plugin revision `8fd5705` kept reachable); tag
`v15.2.0` points to `76ae51145d4c0bab1a53491042a9cf28554fdf5c`.

CLI 15.1.0 / plugin 0.37.0 adopt published API/SDK 15.1.0 (statement member rows), tag `data-sdk-v15.1.0` at
`5deb2bda3b66670758bf182754fd36e90f4f925b` (API Fly v225), spec SHA-256
`f789d9845a4406c5b1c5a3bc5f8ff34beca461b4d78322e508f0165d8a1160f3` (bundle producer revision
`95b08dc7d49902a20c3c80f08ca3c41239cca7d5`). The skills pin uses the same tag commit. As-reported statements carry
the breakdown rows a filing prints (presentation tree nodes with `key` / `dimensions`; `member_facts` in summary and
detailed). Grammar, flags and table columns are unchanged; only `fieldSelection` of the three as-reported operations
changed, so CLI 15.0.0 keeps working against the member API (its JSON passes the new fields through). Separately from
member rows, API main after the 15.0.0 tag added `resolveAlertSubjects` (`invd alerts resolve-subjects`, MCP
`resolve_alert_subjects`): 151 operations, 34 groups.
Published to npm 2026-12-01 at 09:08:30 UTC; tag `v15.1.0` points to `b14ef69cb9165f11909980e16de989ebc78cf391`.

CLI 14.2.0 / plugin 0.35.0 adopt published API/SDK 14.2.0, tag `data-sdk-v14.2.0` at
`7e00170048e8259902b7af33b30f15ef2bc2c3d0`, spec SHA-256
`766d70fcd461a914a4d511972fa78005460d5c9a0cd8a9efd86cf520fa7c64a6`. The skills pin uses the same API
revision. The 13F coverage notice distinguishes the latest processed filing date from a completeness boundary
and uses source-specific metadata in the holders overview.

CLI 14.1.0 / plugin 0.34.0 adopts immutable API/SDK 14.1.0, tag `data-sdk-v14.1.0` at
`de71897beca655a42796c5b218917372a0e21aa5`, spec SHA-256
`11b644bdedbc2e631bded5fc886d151897f2fa976ab682d0d86cf1f45e3b7bd2`.
`invd filings financials` is generated from API x-cli; its basis is `as_reported` on the wire.
The existing `invd financials --basis as-reported --view …` selector grammar is preserved.
Canonical skills are imported from that exact release revision, never a mutable API checkout.
Published 2026-11-29; tag `v14.1.0` points to `b4326797040355caf71c2edf001441d128a107dc`.
Plugin immutable download source is `9520726f201a452fbca7d1e81e50780e07f75149`.
Reference workflow `46251500441` succeeded and public package/manifest/plugin bytes were verified.


CLI 14.0.0 / plugin 0.33.0 adopt the published Data API/SDK 14.0.0 release at
`d7a905bc1b75ba1c10d5be4f32d2f578fd16284c` (`data-sdk-v14.0.0`, API Fly v215), spec SHA-256
`bde768dd31859518331f9ad498bd422d060ddee07b4fe579284f7e357e484cc2`.
Keep the bundle's producer generation base unchanged. Guidance `--review` and internal metadata selectors are
removed; evidence and typed printed-label trust remain. CAGR calculations retain their terminal table adapter
and ordinary selected JSON/plain/CSV output. CLI 14.0.0 was published to npm on 2026-11-29 at 00:00:22 UTC;
the verified remote tag `v14.0.0` points to `9028052f55a625b175bbbb37775e70b7823406c4`.
The plugin's immutable download and normal reference generation base remain
`f3079f1a1bee54e8aabbf00335991bd148235f86`; do not restamp those fields after the release.

The manifest's `fieldSelection` graph validates local dotted selectors against every response branch, composed
object, nullable child, recursive reference and open map. Root `fields` remain the help list; do not use that list
alone to validate a child path. Commands with an API `fields=` parameter still send `--fields` for server validation.

13.3.0 adopts Data API 13.3.0 (delisted subjects served by CIK / unambiguous ticker; descriptions + skill only),
with plugin 0.31.0. Historical reads follow each instrument's measured dataset allowlist: ACA filings are eligible;
financials and insider history are excluded. The exact bundle is API commit
`044c7d6e02eed88f3b3587b826dc382d58bc0180` (`data-sdk-v13.3.0`), spec sha256
`0878cbca1f4c06beb6afdf4189f79185e7a35caf22ec1bb94fb585bee2e4be0c`. Command and flag shapes remain unchanged from 13.2.0. The CLI preserves the API’s specific `not_covered` remedy
(including ambiguous CIK choices), falling back to company search only when the API supplies none.

`invd` 6.x is the CLI of the Data API at `/v1/*` — the contract designed as "v2" (backend `tasks/data-api-v2`), moved
from `/v2` to `/v1` on 2026-11-11 when the old v1 API was deleted. 5.0 = the 4.x commands at the new paths; 6.0 = the
5.0 commands on the conventions shared with the Web CLI `inv` (backend `tasks/cli-api-alignment` C1–C4: exit codes,
three-line error with the API `remedy`, flag meanings, `~/.config/invinite/invd.toml`). 8.0 = Data API 7.0 (backend
`tasks/instruments-and-funds-api` task 5): `instruments`, `funds`, `holders`, `dividends`, `splits` groups; `holdings`,
`fund-holdings`, `etf-holdings`, `etf-weights` removed (`src/cli.ts::REMOVED_COMMANDS` names the replacement in the
unknown-command error, no alias). 8.1 = Data API 7.1 (backend `tasks/data-api-dashboard` A1): `invd alerts list
--symbol` / `-s`, the endpoint filter. 9.0 = Data API 8.0. 10.0 = Data API 9.0 (invinite `tasks-julian/todo-0/data-api-plan-restructure`): 50 operations
moved plan up (standardized financials, dividends, splits, news, funds and every alerts group → `lite`; call comparison,
transcript diff / versions, prosody, price attribution, KPIs, holder changes, the stream → `pro`; `filings datasets` →
`enterprise`). `x-tier` now takes five values and `--help` prints it raw; the 403 hint stays tier-blind (the API's
problem names the plan). 11.0 = Data API 10.0 (invinite `tasks-julian/todo-0/data-api-pricing-v2`): 40 operations moved plan (32 standard → `lite`: filings, filers, documents, guidance, holders, metrics, news items, people, IPOs, offerings; 8 standard → `pro`: transcript, Q&A, stats, investor documents and their two searches); `/v1/me.plan` gains `payg` (credits without a plan; reached Pro minus live data until 17.0, LITE since). The CLI still compares no plan to a tier: `invd auth status` words `payg` as "Pay as you go" (`planLabel`), the 403's own sentence is the first error line. 11.1 = Data API 10.3 (pricing-v2 follow-ups, owner 2026-11-23): `invd me usage` prints a pay-as-you-go account's period tier `payg` (was `prepaid`; the enum has no `prepaid` any more), the `earnings_call` alert events `transcript_provisional` / `transcript_corrected` / `documents_updated` need PRO; no command changed. 11.2 adopts Data API 11.0. The CLI keeps its path-based commands and gives distinct help to `documents`, `filings`, `me` and `alert-users`. 4.x (`/v2`) and 3.x (old v1) call deleted routes and get no fixes.

11.3.0 adds all nine US macro reads with plugin 0.20.0. The single Macro docs tag supplies the generated group help. History accepts the public series ID as a positional or `--series`, and table output includes the appropriate change field. The CLI pins API commit `eb6efa3d3923c38bf26ec67cd88da994ef5ec0ed` for this contract.

11.4.0 (published 2026-11-25) adopts Data API 11.2 with plugin 0.21.0 (134 operations, additive): `insider-trades holdings`, `--owner` on `insider-trades list` (company optional; one of the two required), `metrics vintages` (ONE company: `SINGLE_SUBJECT`), `catalog exchanges|sectors`, `financials --metrics`. No new `meta.reason` (the vintages 404 states its reason in the problem detail). The bundle is the released API commit `082fb6c` (SDK 11.2.0, Fly v185); its base revision field reads `65446951fc2a273962f6be7401b96f0ffaa30156` (the merge of the 11.2 code).

Plugin 0.22.0 (with the next patch publish, 11.4.1; no command changed) replaces the six `claude-plugin/commands/*.md`
by skills: the ten skills of `invinite-data-api` `src/skills/` (vendored, see below) + this repository's CLI-only skill
`invinite-data-cli`; `invd plugin install` copies skill folders.

11.4.2 (not yet published) adopts Data API 11.4 (bundle of API commit `65c52a5`, spec sha256 `b60f0f4a…`, base revision
`c1f58457`; plugin stays 0.22.0, no command changed): 11.3 adds `edgar` to the insider trade / holding `source` enum (a
response field, no parameter), 11.4 adds the optional Event fields `capture_mode` (`live` | `replay`) and
`awaiting_replay`. Neither has an `x-cli` column: `invd events list|get` print the same table / key-value view and
accept the two fields only through `--fields` / `--json <fields>`.

11.5.0 (published 2026-11-26) adopts Data API 11.5 with plugin 0.23.0 (136 operations, additive; backend
`tasks/financialdatasets-parity/2-ownership-forms` task 4): the new group `ownership` (tag `Ownership`, its own
`GROUP_DESCRIPTIONS` line) with `ownership beneficial` (Schedule 13D / 13G; `--filer` / `-f`, `--type` / `-t`,
`--current` / `--no-current`) and `ownership sale-notices` (Form 144; `--owner` / `-o`). No new `meta.reason`. The
vendored `ownership-review` skill and `invinite-financial-data/references/ownership.md` name both routes. The bundle is the released API commit `c39e99e` (SDK 11.5.0, examples captured; its base revision field reads `e6a5ef58`); it also vendors #54's `alert-setup` sentence.

12.0.0 adopts Data API 12.0 with plugin 0.24.0 (BREAKING; invinite-data-api `tasks/directory-listed-default` task 5):
`--is-active` takes `true|false|all` (commander `choices`; default listed today, the API's — the CLI sends nothing
without the flag), also on `funds list`; `--no-is-active` is gone (no alias: `--is-active false` replaces it);
`companies get` without `is_delisted`; `people list` without call operators unless `--include-operators`. The vendored
`invinite-financial-data` `SKILL.md` and `references/earnings-calls.md` follow. The bundle is the released API commit
`d541344` (tag `data-sdk-v12.0.0`, SDK 12.0.0, Fly v193; spec sha256 `14aba1a4…`, its base revision field reads
`0e29760f`).

12.1.0 (published 2026-11-26) adopts Data API 12.1 with plugin 0.25.0 (139 operations, additive; backend
`tasks/financialdatasets-parity/3-earnings-extraction` task 6): `guidance non-gaap` (`--event` / `-e`, `--metric` /
`-m`, `--period-kind`, `--period-end-*`), `guidance kpi-series` (`--kpi` / `-k`, `--segment`, `--period-*`),
`catalog kpis` (`--sector` / `-s`) and `--qualitative` / `--no-qualitative` on `guidance list`. No new `meta.reason`,
no new group (the `guidance` and `catalog` descriptions come from the API's tag descriptions). The vendored
`analyze-earnings-call` skill and `invinite-financial-data/references/earnings-calls.md` name the routes. The bundle is the released API commit `f196ad7` (tag `data-sdk-v12.1.0`, SDK 12.1.0, Fly v195; spec sha256 `55a3697a…`, its base revision field reads `7509d1de`); it also carries the additive `FundListItem.is_active` → an `is_active` column on `funds list`.

12.2.0 adopts Data API 12.2 with plugin 0.26.0 (145 operations, additive over 12.1; backend `tasks/sec-bulk-downloads` task 7): the group
`bulk` (tag `Bulk data`, its own `GROUP_DESCRIPTIONS` line; Enterprise, 0 credits) — `files`, `download`, `export`,
`exports`, `export-status`, `export-download`. The builder marks a download object that states `expires_at` as
`signedDownload` (only `BulkDownload`): its URL is hidden in every rendered format (`withHiddenUrl`,
`<hidden: valid until …>`), `--print-url` prints it and downloads nothing, and a 403 from the file host asks the
operation once more (a second download count) before failing. A download object that states `filename`
(`downloadNamed`, today only `BulkDownload`) also gets `--out <dir>` (that name, reduced by `safeFileName`; an answer
without a usable one is refused) beside `--save`. `export --wait` is hand-written
behaviour on the generated command (`src/job-wait.ts` `JOB_WAITS`: the job's read and download operations; 10 s
backing off to 60 s, any status but `queued` / `running` ends it, three 429 / 5xx / network failures in a row end it;
the job id goes to stderr first, and Ctrl-C or a failure prints the resume commands); `--save` / `--out` on `export`
need `--wait` (an existing `--save` target is refused before the job is created). A job that ends without a file
throws `JobEndedError` (`failed` / unknown → exit 1, `expired` → 3 like the API's 404 for an expired download;
`tests/unit/commands/bulk-exit-codes.test.ts` checks the real process). `REASON_LABELS` + `SCOPE_LABELS` word an export's `coverage.reason` / `coverage.scope`
(`jobCoverageNote`, stderr). The bundle is the released API commit `7a9eca9` (tag `data-sdk-v12.2.0`, SDK 12.2.0, Fly v198;
spec sha256 `ed91cd90…`, its base revision field reads `6b73f048`); it also carries 12.1's patch #69 (`period_kind`
validated on `guidance non-gaap` / `kpi-series`, description fixes; no flag change).

12.4.0 adopts Data API 12.4 (tag `data-sdk-v12.4.0`, reference `c960c8a`, Fly v202) with plugin 0.28.0. The 145 operations retain their CLI grammar. `invd news list` without a scope returns the seven-day market window. News and transcript search accept a company list, and each returns a single ranked page of up to eight passages. The 12.4 bundle and exported CLI reference supersede the earlier pins for new installs.

12.3.0 adopts Data API 12.3 with plugin 0.27.0 (145 operations, additive over 12.2; invinite-data-api
`tasks/market-wide-filings-list` task 5): `invd filings list [symbol...]` takes no symbol (`required: false` from the
parameter, no CLI code: the newest filings of every filer, the last 7 days by default, `--filed-at-gte` /
`--filed-at-lte` move the window, at most 7 days); its table gains the contract column `filer.name` (a null filer or
name prints `—`, an empty cell in `--plain`); `symbol` on `filings list` / `filings search` also takes any filer's CIK
and an open IPO registration's proposed ticker; `ipos list --stage` takes `dormant`. The vendored `analyze-filing`
skill and `invinite-financial-data` `SKILL.md` / `references/filings.md` follow. The bundle is the released API commit
`ac46ec5` (tag `data-sdk-v12.3.0`, SDK 12.3.0, Fly v199; spec sha256 `9e56b323…`, its base revision field reads
`0b012bff`).

## Changes in 13.0.0

CLI 13.0.0 / plugin 0.29.0 adopt the exact API `data-sdk-v13.0.0` reference bundle at
`96c33cb7432fca54c81e838e2545150e5a59006f` (spec sha256 `c1ce8fa33639c84752524dd5c190ce1f7a6b4d8b1c814e5f1b2ef4ac99b861d6`).
The bundle includes 12.4 news/search behavior. The manifest builder resolves the per-type create branches and PATCH's
typed branches plus settings, stores per-type fields/required paths/examples and computes condition/trigger
name collisions across all branches. Structured objects and arrays of objects are JSON flags; nested required paths
include array items. Response union fields are the intersection of branch properties; discriminator values supply
`alert-events tail`'s six feed filters. The four alert catalogs are generated `x-cli` commands.

`src/spec-body.ts` owns body construction and typed help. Raw-only JSON reaches server validation unchanged.
Mixed flags retain all raw fields, override their named paths and validate against the effective type. A condition
edit without a type first GETs the stored alert; explicit types and settings-only writes need no lookup.
Dry-run never performs this lookup and asks for explicit `--type`. All 23 spec examples round-trip through actual
registered flags in `tests/unit/spec-alerts.test.ts`; preserve that check when extending alert schemas.

## Commands come from the Data API's spec, not from this repo

Every plain command — one REST call, printed as a table, a key/value list or JSON — is GENERATED. The chain:

```
../invinite-data-api  spec/openapi.contract.json x-cli { group, action, positional?, columns?, flags?, command?, select? }
  → reference bundle (reference/openapi.json + api-contract.json), copied byte for byte here
  → pnpm cli:manifest → src/generated/cli-manifest.json (committed; /v1 operations only)
  → src/spec-commands.ts registers each operation as `invd <group> <action>`
```

- **To add or change a command**: change `x-cli` in `../invinite-data-api` (the frozen v2 spec), export its reference
  bundle there, copy `openapi.json` + `api-contract.json` here, run `pnpm cli:manifest`. Never hand-write a command for
  a one-call operation.
- **`pnpm cli:manifest:check` is the drift gate**: it fails when the committed manifest is not what `openapi.json`
  produces (the manifest carries the spec's sha256).
- The builder DERIVES what v2 `x-cli` does not state: a list = a response with `data` + `next_cursor` (→ `--all`,
  `--cursor`, JSONL / CSV rows); the view (list + `columns` → table, object + `columns` → key/value, else JSON); body
  flags from the request schema's scalar / list properties one object deep (`--ciks` → `filters.ciks`); a header
  parameter as a flag (`--idempotency-key`); a download object (`{url, sha256 | bytes}` at the root or one level down
  → `--save <file>`; one stating `filename` also `--out <dir>`; one stating `expires_at` is a signed download → URL
  hidden, `--print-url`, one refetch on a 403). Groups spanning several tags (or sharing one) take `GROUP_DESCRIPTIONS`; a spec alias commander
  owns is dropped only through `DROPPED_ALIASES` (both in `scripts/build-cli-manifest.ts`, proposals D7 / D8 of
  `backend/tasks/data-api-v2/10-cli-v4.md`).
- Flags are the parameter names, `_` / `.` → `-` (`filed_at.gte` → `--filed-at-gte`), booleans get `--x` / `--no-x`.
  `x-cli.positional` names the first positional: a company on company lists and a symbol on symbol lists (several
  words → `company=A,B` / `symbol=A,B`; `SINGLE_SUBJECT` in the builder keeps `invd holders` at ONE symbol and `metrics vintages` / `financials debt-schedules`
  at ONE company), `q` on
  searches (words joined by a space), the member id on member routes. A non-variadic positional refuses a second word
  (`allowExcessArguments(false)`), it is never dropped. Every `event_id` command also takes
  `<company> <YYYYQn>` and resolves the event through `GET /v1/events` (said on stderr). A group's `list` is its
  default subcommand (`invd filings AAPL` = `invd filings list AAPL`).
- `x-cli.command` + `select` make ONE command over several operations: `invd financials` picks one of six by
  `--basis` × `--view`; a flag only some of them have is refused on the others. The group's other operations are
  subcommands beside it (`invd financials debt-schedules`): a first word naming one dispatches to it, any other first
  word is the selector's positional; a selector group cannot have a default `list`. `IMPLIED` in `src/spec-commands.ts`
  fills the spec-required `period` there (proposal D10).
- The program uses positional options: every data command carries its own output / paging / metering flags
  (`src/output/options.ts`: `--json [fields]`, `--output`, `--jq`, `--plain`, `--fields`, `--dry-run`, `--yes`, `--no-input`,
  `--show-cost`, and on lists `--jsonl [fields]`, `--all`, `--max-pages`), so an operation's own `--version` never meets the root's.
- `--all` confirmation and `--dry-run` use base quotes from `x-credits`; `--show-cost` sums reported debits from
  `X-Credits-Charged`, not estimates. `x-free-trial: true` marks ordinary reads and searches available on all plans,
  including Free evaluation and existing prepaid accounts. Only that explicit marker grants trial access. Show shared
  access in help and dry runs, keep `tier` and `free_trial` separate in JSON, and never infer licensing from either.
- `--all` walks `next_cursor` / `Link rel="next"` (`src/client/pagination.ts`). A retryable 429 / 503 honors
  `Retry-After`; if the delay exceeds `PAGE_RETRY`'s budget the walk stops instead of retrying early. Neither a
  402 credit refusal nor the older `free_ip_credits_exhausted` 429, nor a problem with `retryable: false`, is retried. A page
  without an answer (timeout, broken connection) is never asked for again: it may have been billed. The walk ends at `--max-pages`
  (`DEFAULT_MAX_PAGES` 1,000, `PageLimitError`) and when a cursor repeats. A failure after written rows exits 7 with the resume
  cursor; Ctrl-C prints the same cursor (`resumeOnInterrupt`) and exits 130; both still deliver the rows read, in every format.
- The two batch writes answer 200 with refused items inside (`src/output/batch.ts`): one line per item, exit 7 when some were
  refused, 1 when all were; `--json` keeps `results` beside `ok: false` and `error`.
- Flag values are checked against the spec before a request (`src/spec-values.ts`): the manifest carries `format` (`date`,
  `date-time`), `minimum`, `maximum`, `pattern` and `enum` of parameters and body fields. `--as-of` with `--filing` is refused
  with `action: ask`. Raw-only JSON bodies stay the server's to judge.
- An operation whose spec `security` is empty sends no key (`auth: false` in the manifest).

## The hand-written ROSTER

`src/hand-written-commands.ts` lists the commands that are NOT one call plus one view (`api`, `auth`, `config`,
`plugin`, `agent-setup`, `completion`, `alert-events tail`, `scripts upload`), each with its reason. `tests/unit/command-roster.test.ts` fails on a
hand-written command missing from it, on a stale entry, on an entry that is also a manifest operation, and on a tree
that differs from the v2 groups + the roster. There is no WebSocket command in 4.0 (`WS /v1/stream` has no `x-cli`).

## Output, errors, exit codes

- Research stderr dates use `latest_processed_filing_date` independently of complete/partial state. The holders
  overview labels its 13F section only; its aggregate date is not a source completeness guarantee. Legacy research
  `through` labels are suppressed at operation boundaries while genuine unrelated boundaries remain. JSON envelopes
  and JSONL/jq rows preserve the received data. A successful `--all --jq` walk never appends a human table header.
  The holders overview keeps this source separation even when legacy responses omit `sections` or return it empty;
  an aggregate filing date cannot stand in for a source-scoped date.
  On manager-quarter reads, the coverage notice is the only empty-table message for a pending or partial result.
  Complete empty tables still say there are no results.
- Data to stdout (table on a terminal, tab-separated when piped, or JSON / JSONL / CSV); progress, cost, the
  `meta.coverage` note (`pending` / `partial`), confirmations and hints to stderr. A hand-written command prints only
  the value it was asked for on stdout (`config get / list / path`, `auth token`, `auth status`). `NO_COLOR` / `FORCE_COLOR`; human output longer
  than the terminal goes through `INVD_PAGER` / `PAGER`.
- `REASON_LABELS` (`src/spec-commands.ts`) words every `meta.reason` of the contract on the stderr source header (a test
  reads the enums from `openapi.json`: a new value fails until it has a label).
- **The machine channel** (`src/shared/json-mode.ts`, 21.0): `--json` writes exactly one compact object on stdout, a failure
  included; `--jsonl` typed `row` records and one terminal `complete` / `partial` / `error` record. The mode is set by the program's
  `preAction` hook (`machineModeFor`), or read from the raw words when commander refused the line (`machineModeOf`). Write it only
  through `writeFinal` (a second call is ignored) and `writeRecord`; a walk registers what it holds with `holdPartial`
  (`src/output/walk-state.ts`), an error that follows an answer carries it with `withAnswer`. `problemOf` builds `error`: the API's
  body with every member as sent, or a local problem of the same names without `status`, `request_id`, `docs_url`; both plus
  `origin` and `exit_code`. The row formats (`--output jsonl|csv`, `--jq`, bare `--all`) have no machine error: exit code only.
  stderr is people's text in every mode, coloured by `errStyle` (`src/shared/style.ts`), never by `chalk`, which follows stdout.
- A failing command ends through `failWith`: it waits until a pipe took everything (`process.exit` cuts at 64 KiB). Never call
  `process.exit` after writing. `EPIPE` on stdout ends the process at once with 7.
- `tests/process/` runs the compiled binary (its own `tsc` copy, never `dist/`) through pipes and on a pseudo-terminal
  (`pty_run.py`, needs `python3`) with a clean home, config directory and environment. A change of the channel is proved there.
- No answer (`NoAnswerError`): `timeout_seconds` (60) per request, 60 s without a byte for a download. A write that may have
  arrived is `outcome_unknown`; nothing but the pages of a walk, `tail` and `--wait` reads is ever sent twice.
- Errors are RFC 9457 problems: `ApiError` keeps `title`, `detail`, `code` and the whole body. `printError` prints a few
  lines (C2): `✗ <detail>  (<code>)` (one per `errors[]` item, max 8, plus `omitted_count`), the remedy (`apiErrorHint`'s `invd`
  command for `unauthorized` / 401, `plan_required`, `insufficient_credits`, else the body's `remedy`; `not_covered` uses the API remedy with a company-search fallback),
  `Try: --period quarterly` for the API's one-edit suggestions (`setCallerFlags`), then `request_id  ·  docs_url`; never the HTTP
  status; `Error:` for `✗` under `NO_COLOR` / `TERM=dumb`. An answer without a `code` (a proxy page) is typed from its status like
  the SDKs do (`upstream: true`), no id invented. Exit codes (`EXIT` in `src/shared/errors.ts`, shared with `inv`): 0 ok, 1
  refused / failed, 2 usage (commander errors via `bin/invd.ts`, a group without its subcommand, `UsageError`, problem codes `invalid_parameter` /
  `unknown_parameter` / `cursor_mismatch`, a needed answer under `--no-input`), 3 not found (`not_found`,
  `not_covered`, 404), 4 auth (no key, 401, `unauthorized` / `forbidden`), 5 integrity, 6 credits / plan (402,
  `plan_required`, `insufficient_credits`), 7 partial (an `--all` cut by a failure or `--max-pages`, short download, closed pipe).
- Interrupts: `src/shared/signals.ts` is the one SIGINT / SIGTERM handler (`installSignalExit` in `bin/invd.ts`): it stops
  the spinners, runs the cleanups registered with `onInterrupt` (download `.part` removal, `auth login` server, walk
  resume line) and exits 130 / 143. Never add a `process.on('SIGINT')` elsewhere.
- Prompts are written to stderr and need stdin and stderr to be a terminal. `confirmCost` (a costly `--all`) takes `--yes`.
  `confirmInPerson` never does: `src/shared/consent.ts` `IN_PERSON` lists the operations only a person may run (deletes, secret
  rotation, test deliveries), for the generated commands and, by path, for `invd api`, which also refuses to approve or decline a
  change an assistant prepared. A new operation of that kind goes into that list (a test fails on a missing DELETE, `:test` or
  `:rotate-secret`). `promptInteractive` (`plugin`, `agent-setup`) refuses with exit 2 naming the flags that answer it.
- Downloads go through `saveVerified` (`src/client/download.ts`): `.part` + rename after the size / SHA-256 / media
  type checks; files are fetched keyless from their stated `url` (public, or a short-lived signed one; a non-2xx is a
  `DownloadStatusError` carrying the status).

## Config and keys

`src/config/config-manager.ts`: `$XDG_CONFIG_HOME/invinite/invd.toml` (`~/.config/invinite`, `%APPDATA%\invinite`;
`INVD_CONFIG_DIR` replaces the directory; `vitest.config.ts` sets it, and `tests/setup.ts` gives every test file a
temporary home, XDG roots and working directory — `tests/unit/shared/test-home.test.ts` guards it), `./.invd.toml` (`--local`), precedence flags > env >
local > global; flat TOML only (`src/config/toml.ts`). The directory is shared with the Web CLI `inv`
(`config.json`): invd reads, writes and deletes only `invd.toml` (and its `invd-update-check.json`) there and never removes the directory. An older
install is carried over once (5.x / 4.x `invd/config.toml`, else the 3.x `conf` JSON from its platform path, never
from `INVD_CONFIG_DIR`), old file kept, one stderr line. Keys (`src/config/auth.ts`): `INVD_API_KEY` >
`INVINITE_DATA_API_KEY` > `./.env` (either name) > keychain (optional `keytar`) > `invd.toml api_key` (never a project
file). A project file's `base_url` must be a loopback host and `invd api` refuses an absolute URL off the API origin:
nothing a cloned repository or a pasted URL holds may send the key to another host. The update notice (`src/update-notifier.ts`) checks npm once a day — never in CI, under vitest, without a
terminal on stderr, or with `INVD_NO_UPDATE_NOTIFIER`.

## The plugin's skills: vendored, generated, gated

- **The Data skills are vendored, never hand-edited.** `invinite-data-api` `src/skills/` (served by its MCP
  server, guarded there against the tool roster) is the source of `claude-plugin/skills/<name>/` for every folder but
  `invinite-data-cli`. Only `pnpm skills:import -- --from ../invinite-data-api --rev <committed sha>`
  (`scripts/import-skills.ts`) writes them: it reads the revision with `git ls-tree` / `git show` (never the API's
  working tree), appends one footer line to each vendored `SKILL.md` (the only CLI mention in them), drops a folder the
  revision no longer has, and writes `reference/data-skills.pin.json` (repository, 40-hex revision, per file the sha256
  of the source and of the written bytes). `pnpm skills:import:check` (CI) recomputes the written hashes and fails on a
  hand edit, an unpinned file or folder, or a pin from another repository. Adopting a new API revision = commit there,
  `skills:import`, commit the plugin, then `reference:export` (the plugin snapshot also hashes the pin).
- **The CLI skill** `claude-plugin/skills/invinite-data-cli/SKILL.md` (`name: invinite-data-cli` = its folder,
  `allowed-tools: Bash(invd *)`) holds only CLI facts: transport selection, the MCP ↔ CLI mapping table,
  prerequisites, grammar, output / pagination flags, CLI-only specifics (financials flags, chartlang upload, batch,
  `--save`), common patterns and tips. The data rules live in the vendored `invinite-financial-data`, in MCP tool terms.
- **Its command block** lives in `claude-plugin/skills/invinite-data-cli/references/commands.md`, between
  `<!-- invd:commands:start -->` … `end`, written by `pnpm skill:commands` (`scripts/build-skill-commands.ts`) from the
  manifest + the roster; `skill:commands:check` and a test cell fail on drift. Edit only inside an
  `<!-- invd:hand:<command> -->` block (one per roster entry, carried over verbatim); the prose around the block is
  hand-written. Each example is the second `--help` example of `src/examples.ts` (positional + required flags + the
  spec's `x-example-params`, valued with the spec's parameter `example`s); `invd financials` appears once for its six
  operations.
- `tests/unit/doc-commands.test.ts` resolves every `invd …` line (fenced, or an inline code span) of `README.md`, the
  agent and every `.md` under `claude-plugin/skills/` against `createProgram()` (default subcommands and variadic
  positionals included): an unknown command, flag or stray positional fails. `invinite`'s docs read this repo only
  through its committed snapshot (`pnpm reference:export`, rerun after a command change).
- **The installer** (`src/commands/plugin.ts`, also `agent-setup`): `installPlan` walks `claude-plugin/skills/` once and
  both `install` and `installedPaths` (what `uninstall` removes) read it. Claude / Codex / Copilot get the skill
  folders (byte-equal; Codex / Copilot drop only the CLI skill's `allowed-tools`); OpenCode (global only) gets
  `command/invinite-data-cli.md` (the CLI skill with `references/commands.md` appended) plus the agent. A skill the
  server drops goes into `RETIRED_SKILLS`, so both verbs remove the installed copy (footer checked). Uninstall
  prunes emptied folders below the runtime's directory, never the directory itself. `LEGACY_PATHS` lists the exact files plugin 0.21.0 wrote and this
  one no longer ships (removed on install and uninstall; never a glob).
- **Dev links**: `.claude/skills/<name>` are directory links into `claude-plugin/skills/`; `.codex/skills/`,
  `.cursor/skills/`, `.agent/skills/` link to `.claude/skills/<name>`. A dangling link fails nothing in CI: check with
  `find -L . -type l -not -path './node_modules/*'` (prints only dangling links).

## Traps

- `pnpm build` wipes `dist/` first — `tsc` never deletes the output of a removed source file, and `files: ["dist"]`
  would publish it.
- `src/generated/cli-manifest.json` is copied into `dist/` by `scripts/copy-manifest.mjs` (`tsc` copies no JSON).
- Breaking command names are allowed pre-release: no alias commands.
- Publishing is by hand, no CI: the gitignored `.npmrc` reads `${NPM_ACCESS_TOKEN}`, which `export $(cat .env | xargs)`
  supplies (`~/.npmrc`'s token is stale). `publish:version` bumps PATCH — a breaking command surface sets the version
  explicitly (`pnpm version X.Y.0 --no-git-tag-version`) and publishes with `pnpm publish --access public`. A 3.x fix
  publishes from the `cli-3.x` branch with `--tag v3-maintenance` so it never becomes `latest`.
- The plugin identity snapshot (`reference/data-plugin-identity.snapshot.json`) refuses uncommitted plugin edits: commit
  the plugin files first (a skills import included), then `pnpm reference:export`, then commit the snapshot.

## Versioned reference exports

`pnpm reference:export` exports Commander registration and plugin packaging into
`reference/` using ONLY this repository's source and its pinned `openapi.json`.
`reference:check` rechecks source/spec hashes, fingerprints and registration without
authentication, network requests or sibling source. Source introspection safety
and freshness tests belong here. `.github/workflows/check.yml` checks the manifest,
skill, references, tests and build, and uploads an immutable SHA-named reference
bundle for frontend docs consumption. Consumers import it without reading CLI source.
The plugin export checks that its download revision really contains the hashed
source: commit plugin edits before exporting a changed immutable plugin download.
CLI packaging/release remains this repo's `build`/`prepublishOnly`/`publish:version`
flow and npm credential; never reintroduce frontend command generation.

Adopt API contracts from a versioned `invinite-data-api` reference bundle: copy its
`openapi.json` AND `api-contract.json` together (`check-api-contract.mjs` checks their
identity and provenance), run `cli:manifest`, `skill:commands`, `reference:export`, then the
corresponding `:check` commands and mocked tests. The reference records exact API
spec identity, CLI version, checkout base revision and source hashes.


Events/alerts CLI release: Data API/SDK 13.4.0 is published and the exact released e5 bundle adds
insider_trade, holder_change, ipo_stage, beneficial_ownership and insider_sale_notice. The manifest supplies the
strict fields and examples; workflows and body help describe their scope and minimum tiers. The normal skills
import is pinned to `e5c69dcfb50c9a1958225faf3f4ad4b0983877a3`. CLI 13.4.0 and plugin 0.32.0
use these immutable reference pins. Commit plugin source before `reference:export`; actual registry publication
and installed-version verification are recorded separately from generation.
