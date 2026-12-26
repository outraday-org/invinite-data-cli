---
name: analyze-earnings-call
description: Use when the user asks about a company's earnings call that already happened — how the quarter went, what management guided, what analysts pushed on, how the tone changed from the previous call — for the latest call or a named fiscal quarter, with timestamped evidence.
---

# Analyze an earnings call

## 1. Find the call

- Latest call: `get_event company=AAPL` (it resolves the latest held call itself).
- A named quarter: `get_event company=AAPL fiscal_year=2026 fiscal_quarter=3`.
- Keep the `event_id` for every later call. If `has_transcript` is false, say there is no transcript yet and stop.

## 2. Read the parts

Start with `include=["outline"]` (1 credit): the topics of the prepared remarks and a short title per question, with times.
It shows which parts and passages the question needs. Its titles are Invinite's own AI-generated wording: never quote one as
the speaker's words. No outline (calls before 2026-12-26 mostly have none): go on with the parts below.

Then one `get_event event_id=<…>` call with the parts the question needs (each is billed separately):

- `press_release` — the reported figures.
- `guidance` — each item's metric, target period, value (a range, a point target served as `midpoint`, a one-sided
  bound, a statement or a withdrawal), `statement_kind`, basis and `direction` against the prior call.
- `qa` — the analyst questions and the answers; `participants` for names and firms.
- `comparison` — this call against the company's previous call: tone shift, hedging and uncertainty, new and
  dropped topics.
- `stats` — talk time and Q&A length.
- Optional: `kpis` (KPI mentions with their sentence), `price_attribution` (minute price moves next to what was said),
  `documents` (CFO commentary, shareholder letter) when the event `has_documents`.

Take the exact wording only where a claim needs it: `search_transcripts event_id=<…> q="<words>"` (`mode=literal` for
an exact figure or term; 2 credits) before the full transcript (`include=["transcript_turns"]`, 5 credits). A long
call comes in pages of whole turns (`state: "partial"`): follow `truncation.retry` (`piece_from`, the version
pinned). The transcript is billed once: its further pages are free for 60 minutes after the first one (`get_event`
itself stays 1 credit per call). Read on only while the question needs it. The paragraphs inside a long turn are generated
structure; the words are the speaker's.
For a check against reported numbers: `get_financials company=AAPL period=quarterly limit=2`.

Adjusted figures and operating KPIs come from the results release itself (1 credit each):

- `call_api operation_id=listNonGaapMetrics query={event: "<event_id>"}` — adjusted EPS, adjusted EBITDA, free cash flow and the
  other non-GAAP figures as printed, each with the GAAP figure it starts from and the adjustment lines. A row with
  `reconciled: false` does not add up and is shown as printed: say so instead of correcting it.
- `call_api operation_id=listKpiSeries query={company: "AAPL", kpi: "<key>"}` — one operating KPI across periods (an airline's
  load factor, a bank's net interest margin); the keys of a sector are in `invinite://catalog/kpis`. `yoy_change` is
  points for a percent KPI, percent otherwise.

## 3. Write the analysis

- **Results vs guidance**: the reported figures against the guidance given on the prior call (one metric's guidance
  across calls: `call_api operation_id=listGuidance query={company: "AAPL", metric: "revenue"}`).
- **Guidance**: each item with its value and unit, period and GAAP / non-GAAP basis. A point target (a 17 % tax rate,
  a $0.27 dividend per share: `midpoint` with `low` and `high` null) is a value, as are zero and negative targets.
  Guidance without a number (a statement such as "we expect margins to expand") carries `statement_text` and its
  `qualifier`; quote it. A withdrawal is reported as withdrawn even when it has no statement (only `prior_item_id`).
- **Kinds**: say what each statement is (`statement_kind`): an outlook, a capital-allocation intention (not a
  declaration), a declared dividend (not a payment) or an authorized buyback (not its execution); null is
  unclassified, never a guessed kind. A dividend from the call stays a Guidance item: it is no dividend-calendar
  entry, and paid dividends come from `get_company include=["dividends"]`.
- **Guidance changes**: raised, lowered or maintained only where the API compared the item (`change_vs_prior` set:
  same metric key, period, basis, kind, unit and currency, numbers on both sides); quote those deltas. `new` means no
  comparable prior item was matched, not a first-ever forecast; do not compute a change the API did not.
- **Adjusted results** (if fetched): the non-GAAP figures with their reconciliation, and the KPI series against the
  same quarter a year earlier.
- **Analyst focus**: the three main themes of the Q&A, who asked (name and firm), and where management did not
  answer directly.
- **Tone change**: what the comparison shows against the previous call.
- **Price moves during the call** (only if fetched): the largest minutes and what was being said. Word it as
  coincidence in time, never as the cause; pre-market bars are sparse.

## 4. Evidence

- Every quote or claim from the call carries the speaker and its `[m:ss]` timestamp (from `start_ms`).
- A passage from a company document carries its title, year and page and is described as the company's statement.
- Separate what was said from your interpretation; cite the event id.
- Flag what is missing (no press release, no guidance extracted, no comparison yet) instead of inferring it.

Without a connected Invinite Data MCP server, load the `invinite-data-cli` skill: it maps every tool named here to an `invd` command.
