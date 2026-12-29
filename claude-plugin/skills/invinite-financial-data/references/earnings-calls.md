# Earnings calls and investor documents

Read this when the question is about a company's calls: when the next one is, what was reported, guided or asked,
how the tone changed, or where something was said.

## The calendar: `list_events`

- Without `company` it lists the window today + 14 days (at most 92): "calls in the next two weeks" is one call with
  no arguments. `status=live` lists the calls in progress now.
- With `company` (comma list allowed): the company's calls; `from` / `to` (scheduled date), `fiscal_year` /
  `fiscal_quarter`, `sort=-scheduled_at` for the newest first, `status` `upcoming`, `live` or `ended`.
- `type` defaults to `earnings_call`; `all` adds investor days, conferences and AGMs
  (`invinite://catalog/event-types`). Every plan, the Free trial included; 1 credit.
- Each event says `date_status` (`estimated`, `unconfirmed`, `confirmed`, `postponed`, `cancelled`): never present an
  estimated date as confirmed. A date-only event has no time of day: give its date only. `session` is `bmo` (before
  the open), `amc` (after the close) or `intraday`.
- `has_transcript` false means there is no transcript yet: say so instead of summarising the call.

## One call: `get_event`

- `company` alone = its latest held call; `company` + `fiscal_year` + `fiscal_quarter` = that quarter's call; or
  `event_id`. No `list_events` call is needed first. The event itself is on every plan, the Free trial included (1 credit).
- The event names its filings: `results_filing` (the earnings 8-K / 6-K) and `periodic_report` (the 10-Q / 10-K,
  null until filed). Read one with `read_filing accession=<…>`.
- `include` adds parts; each is a separate billed operation. Every plan, including the Free trial, and existing prepaid accounts can read the parts below
  within the daily media budgets for audio and slides. Use only the parts needed.

| Part | What it is | Credits |
|---|---|---|
| `outline` | the topics of the prepared remarks and a short title per question, with times | 1 |
| `press_release` | the results release | 1 |
| `guidance` | guidance items extracted from the call | 1 |
| `participants` | executives and analysts on the call | 1 |
| `news` | the call's news items | 1 |
| `qa` | each analyst question with the answer | 1 |
| `comparison` | this call vs the company's previous call: similarity, new and dropped topics, hedging and uncertainty changes | 1 |
| `stats` | talk time, Q&A length | 1 |
| `kpis` | KPI mentions with their source sentence | 1 |
| `transcript` | the plain text | 5 |
| `transcript_turns` | speaker turns with `start_ms`; long turns in paragraphs | 5 |
| `slides`, `audio` | slide deck and recording links, within daily budgets (429 past them, not charged) | 5 each |
| `documents` | investor documents of the call | 1 |
| `prosody`, `price_attribution`, `transcript_versions` | voice features, minute price moves next to what was said, published versions | 1 |

Read from the cheapest to the most detailed: the outline says what the call covers and where; press release, guidance, Q&A and comparison usually answer; take the
transcript only when a claim needs the exact wording. A long transcript is answered in pages of whole paragraphs
(`transcript`) or turns (`transcript_turns`; a very long turn is cut after a sentence), `state: "partial"` with `truncation.retry` = the same `get_event` with
`piece_from` and `transcript_version` (pinned, so a newer version cannot shift positions). The
transcript is billed once: after its first page (5 credits) the further pages of the same version are free for 60 minutes; the
event itself (1 credit) is billed on every `get_event`. `response_format=detailed` needs fewer pages, and
`search_transcripts event_id=<…>` (2 credits) finds one passage for less. `press_release`, `prosody` and
`price_attribution` page the same way (whole paragraphs or list entries) and are billed on every page; `slides` continue by `slides_pages` (a page range such as `11-40`).

## Reading the parts

- Every `*_ms` field is milliseconds from the call's start: cite it as `[m:ss]` with the speaker. `qa_start_ms` is
  where the Q&A begins.
- Outline titles, and the `question_title` of a Q&A pair, are AI-generated in Invinite's own wording: never quote one as the
  speaker's words. Find the wording with `search_transcripts event_id=<…>`. A turn that only thanks is no question, so
  `seq` can skip numbers; a `title` of null has not been written yet. Earnings calls and investor days from 2026-12-26 on
  have an outline, few earlier ones do. `turn_index` (`response_format="detailed"`) is the position in `transcript_turns`, also on a call without times.
- The paragraphs of a long turn in `transcript_turns` (`paragraph_offsets`, code points into that page's `text`) are generated structure
  at subject changes. The words are the speaker's: quote them, never the paragraphing. No offsets = one paragraph.
- Guidance: read [Guidance items](#guidance-items) below before quoting or comparing one.
- Reported non-GAAP figures: `call_api operation_id=listNonGaapMetrics query={company: "NVDA", metric: "eps_adjusted_diluted"}`
  — each figure as printed in the results release with the GAAP figure it starts from, the adjustment lines and
  `reconciled` (the arithmetic check; `false` = served as printed although it does not add up). `source` names the
  release and the table cell.
- KPI time series: `call_api operation_id=listKpiSeries query={company: "DAL", kpi: "load_factor"}` — one value per
  KPI, period and segment from the release tables first, then the release text, then the call (`origin`), with
  `xbrl_check` against the 10-Q / 10-K. A series exists where the company's sector catalog names the KPI:
  `invinite://catalog/kpis` (or `lookup_catalog catalog=kpis query=airlines`).
- `price_attribution` lines up minute returns with what was being said: present it as temporal coincidence, never as
  the cause of a move. Pre-market bars are sparse.
- Investor documents (CFO commentary, shareholder letters, decks, annual reports) are company-published: quote them
  with title, year and page, as the company's statement, not as verified fact.
- Files to open or download: `slides` (the deck) and `audio` (the recording) add a public link that needs no key, and so does the
  transcript PDF of `transcript_turns`. With the plain `transcript`, or for the PDF alone, use `include=["transcript_versions"]` (1 credit plus 1 for the event).
- A company's investor documents beyond one call (annual reports, investor-day decks):
  `call_api operation_id=listInvestorDocuments query={company: "NVDA", kind: "presentation"}`; kinds in
  `invinite://catalog/document-kinds`.
- Two versions of a transcript: `call_api operation_id=getTranscriptDiff path_params={event_id: "<event_id>"} query={from: <version>, to: <version>}`
  (5 credits).
- The people on a company's calls: `get_company include=["people"]`; one person or all analysts:
  `call_api operation_id=listPeople query={company: "NVDA", role: "analyst"}`. Call operators are left out of `listPeople`
  unless `include_operators: true` (or `role: "operator"`); `operation_id=listParticipants` still lists them as a call's
  speakers.

## Guidance items

Each item names the metric as stated (`metric`), its canonical key (`metric_normalized`) and the target period
(`period_label`, `period_kind`), with `unit`, `currency` and the `basis` (`gaap`, `non_gaap`, `unknown`). The concise
table already shows the useful value per item; quote it with its unit and period.

- **The value.** A range is `low` to `high` (with its `midpoint`). A point target is served as `midpoint` with `low` and
  `high` null: a 17 % tax rate or a $0.27 dividend per share is a value, not a missing number. Only `low` is a floor
  (at least), only `high` a ceiling (at most). Zero and negative targets (a net expense) are values too. Amounts are
  in base units (USD, not millions); per-share keys (`eps_gaap`, `dividend_per_share`) are per share.
- **No number.** A statement keeps its wording in `statement_text` with a `qualifier`: `directional` (higher /
  lower), `reaffirmed`, `range_unspecified`. A withdrawal has `qualifier` `withdrawn` or `direction` `withdrawn`; one
  carried over from the prior call can have no statement at all, only `prior_item_id`: report it as withdrawn, not as
  an empty row. `qualitative: false` lists the items with at least one number, `qualitative: true` the statements and
  withdrawals.
- **The kind** (`statement_kind`): `outlook` (a forecast), `capital_allocation_intent` (an intention, not a
  declaration), `dividend_declared` (a declared dividend: not a payment), `repurchase_authorized` (an authorized
  buyback: not its execution). Null means the kind is not resolved: call it unclassified, never infer one. Filter with
  `call_api operation_id=listGuidance query={company: "AAPL", statement_kind: "dividend_declared"}` (a comma list;
  `unclassified` selects the unresolved items).
- **Dividends stay in Guidance.** A dividend a company declared or intends on a call is a Guidance item, not a
  dividend-calendar entry and not a payment: give the ex-date, pay date or amount paid only from
  `get_company include=["dividends"]`, and never present a Guidance dividend as paid or scheduled there.
- **Against the prior call.** `direction` is `raised`, `lowered`, `maintained`, `withdrawn`, `new` or `unknown`; `new`
  means no comparable prior item was matched, not the company's first forecast ever. `change_vs_prior` (the deltas)
  is set only where the API found a visible prior item of the same company, metric key, period, basis, kind, unit and
  currency with numbers on both sides; null otherwise. Quote the deltas it gives; do not compute a change yourself
  across items it did not match.
- **One metric across calls**: `call_api operation_id=listGuidance query={company: "NVDA", metric: "revenue"}`. `metric`
  takes canonical keys only: a named key (`revenue`, `eps_gaap`, `dividend_per_share`, `other_income_expense_net`,
  …), `segment:<slug>`, `segment_growth:<slug>` (a segment's growth, such as Apple's Services) or `other:<slug>` (a
  company-specific metric, the key the rows show). The generic `other` bucket is retired and answers 400: take the key
  from a row instead. `revenue_growth` is total revenue growth.
- **Paging.** A cursor from before the current Guidance contract answers 400 `cursor_mismatch`: start again from the
  first page without `cursor`. A cursor also belongs to its filters: change `statement_kind` or `metric` and start
  again too.
- Citations: `response_format=detailed` shows each item's cited sentences (`sources`) and `source_url`, the results
  release it was read from (null for an item from the call only). Interpret the `confidence` score alongside the
  citations; it is not a probability.

## Where something was said: `search_transcripts`

- Use `scope=transcripts` (the default) for spoken passages and slides, or `scope=documents` for investor documents.
  For transcripts, give one `company`, a comma list of up to 50, or omit it for every company; `scope=documents` takes ONE company. Without a company or
  `event_id`, the default is the last 365 days. With a scope, dates are optional and every matching call is included.
- One page holds at most 8 hits, ordered by relevance or newest first for `mode=literal` (case-sensitive exact text).
  Across every company or more than 10 companies without an event, keyword search ranks the newest matching passages. Narrow with `company`, `event_id`, `from` / `to` or
  `type` (transcript, prepared, qa, presentation). Each hit includes its call and passage.
- Retry “Search is temporarily unavailable” once after the retry delay. A disabled search requires enablement.
  Neither failure is billed.
- Transcript and investor-document searches cost 2 base credits per call. A `Coverage: pending` note means no hits is not proof the topic was never mentioned.
- To group transcript search results one row per event (with `best_hit`, `matched_passages`, canonical `filings`, and
  `expand`): `call_api operation_id=searchTranscriptGroups query={q: "Blackwell", company: "NVDA"}` (2 base credits;
  defaults to spoken passages, `source="spoken,slides"` (or `source="slides"`) opts into slides). To connect a known call (`event_id`) with its
  linked filing, Q&A, guidance, or filing diff deterministically:
  `call_api operation_id=getDiscoveryEvidence query={event_id: "<event_id>", include: "related_filing"}` (1 base credit
  plus each selected `include` part's cost, or 2 base credits when `q` is also sent).
