# Financial statements, metrics and lineage

Read this when the question is about a company's reported numbers: statements, margins, growth, segments, where a
number comes from, or how it changed since it was first filed. Companies only: a fund has no statements.

## Statements: `get_financials`

- `company`: one ticker or CIK, or a comma list of up to 50. A list plus one `fiscal_year` (and `fiscal_quarter`) is a
  cross-company snapshot: one call for the whole comparison.
- `statement`: `income-statement`, `balance-sheet`, `cash-flow`, or `all` (default).
- `period`: `annual` (default), `quarterly`, `ytd` or `ttm`. The default stays `annual` when you pass
  `fiscal_quarter`: for one quarter send `period=quarterly fiscal_year=2025 fiscal_quarter=3`.
- Range: `fiscal_year_from` / `fiscal_year_to`; otherwise `limit` periods (default 4), newest first.
- `basis=standardized` (default): values keyed by metric ids that mean the same for every company
  (`is_total_revenue`, `is_net_income`). Read `invinite://catalog/metrics` before choosing or explaining an id.
- `basis=as_reported`: the company's own XBRL concepts and line labels, as filed.
- `reported_only=true` works on **both** bases (`standardized` and `as_reported`): it keeps only directly reported
  values (`quality === "reported"`) plus necessary structural ancestors (which carry `value: null`, never an unknown
  or derived number).
- `display_sign` (`as_reported` only): `as_filed` (default) or `cash_flow_direction` (negates cash outflows and
  transforms any attached canonical cash-flow proof to match the displayed sign).
- `view=summary` (default) shows statement values. `view=detailed` adds a short `formula` (`method` and `expression` in
  words, such as `fy - ytd9m`), `source_cell` coordinates and filing lineage (`fact_id` for standardized).
  `view=presentation` follows the filing's statement tree. The whole proof with its operands: `explain_fact` with the
  `fact_id`; as reported, `call_api operation_id=getAsReportedFinancialsDetailed` with `metrics=<concept>` and one period.
- `metrics` keeps only the lines you need (metric ids; with `basis=as_reported` the filer's concepts), comma-separated.
  Use it when the question is about a few numbers. All three statements for the default four years fit one call.
- A longer answer (many periods, the detailed view of several years) comes in pages of whole lines, each line with all its
  periods: `state` is `partial` and `truncation.retry` is the next call (`piece_from`, 1 credit). Follow it only for lines
  you still need. A heading with `context: true` has its value on another page.
- The structured answer states a common member once, in `defaults` (`unit`, `currency`, and per quality in `by_quality`
  the `source_kind`, `proof_status` and `reason_codes`), and a line or cell only where it differs. Concise: `periods` once,
  then `statements.<name>` as lines `{id, values}` with one value per period in that order; a list is always one entry
  per period (`"default"` = the default applies), `quality` is stated where it is not `defaults.quality`, and `not_stated`
  lists the periods whose filing has no value for the line. Detailed: period rows with `facts`; every cell has `value` and
  `quality`. Each statement names its own `accession`: a later filing can restate one statement alone. `left_out` names
  what is missing and where it is. Any other absent member is null.
- Every numeric cell across all three views and both bases (including As-Reported summary and member rows) carries
  `quality` (`reported`, `calculated`, `estimated` or `null` for insufficient proof), `source_kind` (`xbrl`, `html`,
  `press_release`, `calculation` or `null`), `proof_status` (`complete`, `partial`, `unavailable`), `reason_codes`,
  `unit_kind` (`money`, `shares`, `per_share`, `ratio`, `percent`, `unknown`), `unit`, `currency` (ISO 4217 for
  monetary / per-share cells, else `null`) and `scale` (nullable original multiplier). Concise tables mark `≈` for
  `estimated`, `ᶜ` for `calculated` and `?` for `null` quality. Never label an estimate or unknown-quality cell as
  filed.
- For Apple's Products and Services net sales, use `get_financials company=AAPL basis=as_reported view=presentation
  statement=income-statement period=quarterly limit=1`. Presentation includes the breakdown rows the filing printed,
  with each member's caption and dimensions. A group header has no value. Follow the filed order and align rows
  across periods by `key`, since two concepts can both have a line labelled Products.
- In as-reported summary and detailed, the consolidated lines are in `facts` and the printed breakdowns are in
  `member_facts`. Use their `concept`, `dimensions` and `key` to identify the requested value.
- For a source cell, inspect the valued presentation node or detailed row in the JSON (`response_format=detailed`).
  Use that row's `accession` with `read_filing` and locate the original HTML element by `source_cell` (public
  `version_ref`, `table`, `row`, `column`, printed text and scale) or `html_tag_id` when present. A derived cell has
  no direct source cell of its own; trace its reported and estimated inputs in the proof's `operands`.
- Which lines add up to a total: in `view=presentation`, and as reported also in `view=detailed` (JSON,
  `response_format=detailed`), a line
  can carry `calculation`, a list of `{concept, weight}` (as reported: the filer's own calculation linkbase) or
  `{metric_id, weight}` (standardized: the catalog's children). As reported, `value = Σ weight × term value` is the
  filer's stated relation when the total and every term have reported, not derived, values; an inconsistent linkbase
  or a restated term can still leave a difference (weight 1 adds, -1 subtracts; weights follow `display_sign`).
  For derived TTM, YTD or differenced-quarter values, keep `calculation` as relation metadata, not proof that the
  displayed parts add up. Standardized, a reported total can differ from its catalog terms (unstated or unclassified
  parts). On either basis, show any difference as a remainder without changing the values. Per-share values are not
  additive monetary totals. Use the relation to reconcile a total or to build a flow (Sankey) diagram. A term can name
  a line the response leaves out (`metrics`, `reported_only`, or no value that period): show that gap, never invent
  the value. `formula` is different: it says how Invinite derived a value. A line without `calculation`, or an older
  point-in-time rendering, has no stated relation.
- Point in time: `as_of=YYYY-MM-DD` returns the newest rendering filed on or before that day (what an investor could
  have known). `filing=<accession>` returns exactly that filing's rendering. The selected version determines
  both the consolidated lines and the available member rows.
- A row whose `source.is_preliminary` is true is preliminary: say so when you quote it, and say which of the two it is.
  `source_kind` `press_release`: the earnings release (8-K), before the 10-Q or 10-K. `source_kind` `xbrl` with the reason
  `preliminary_calculation_pending`: the filed 10-Q or 10-K itself, whose full calculation still runs for a few minutes;
  its ratios, growth and TTM values are not updated yet. Never call that one an earnings release.
- Only some metrics: `get_financials company=AAPL metrics=is_total_revenue,is_net_income` (as reported: XBRL concepts,
  and `display_sign=cash_flow_direction` to show cash outflows negative).

State the unit and reporting currency each cell gives (`unit_kind`, `unit`, `currency`, `scale`). Foreign issuers
(20-F, 40-F, qualified 6-K) keep their original reporting currency (for example EUR) on every monetary and per-share
cell without silently converting or inferring USD. Per-share values follow later stock splits (the detailed view also
shows `value_as_reported` and `split_factor`). Never mix annual and quarterly values in one column without labelling
them, and always preserve `≈` and the uncertainty reason when quoting an `estimated` value.

## Discover selectable filing renderings

Resolve the company, then choose basis, statement and period. Use `search_endpoints` to discover
`listFinancialFilings`, then `call_api operation_id=listFinancialFilings
query={company: "AAPL", basis: "as_reported", statement: "income-statement", period: "annual"}` (1 credit
per page). Follow every `next_cursor` with the same scope. Preserve partial/pending coverage; an incomplete list
is not proof of absent history. Only stored queryable renderings are included, including superseded history.
General SEC filings and the sources of displayed values do not establish selectable membership.

Send a returned `accession` unchanged to `get_financials filing=<accession>` with the same scope. Rendering A may
cite facts from B: choose A, not B. A rendering includes comparison periods and applicable derived values;
`reported_only` controls derived values and optional value filters can yield an empty display. The inventory
ignores selected filing, As-of, year bounds, layout and sign. For a snapshot, use `as_of=YYYY-MM-DD` separately:
it selects the latest rendering of each period known by that New York day, potentially across several filings.

## Screen listed companies and compare the results

Find the fields by name first: `lookup_catalog catalog=screen-fields query="revenue growth, net margin, P/E"` (several at
once, no credit); each row names the operators, supported bases and unit. Never page through the whole list.
A screener key can differ from the metric id: the price multiples are `closing_*`, growth ends in `:yoy` or `:qoq`. Every plan, including the Free trial, and existing prepaid accounts can use both Screen and Matrix within their limits.
They read prepared latest values for `ttm`, `annual` or `quarterly`. `basis` sets the request default (`ttm` when omitted); any filter leaf, column (`{field, basis}`) or sort (`{field, basis, direction}`) in `screen_companies` may pin a different period, and Matrix `metrics` accepts `field@basis` pins (never `"default"`, never `@` inside `screen_companies`, and never a period pin on typed identity fields). Inherited projections return bare field keys; pinned projections return `field@basis` (even when equal to `basis`), and `value_flags` uses the same keys. Requests with any pin add `default_basis` and `period_ends` (one ISO date per used basis, or `null` when unavailable) while keeping `basis` and `period_end` as the reference pair only — never use that reference date to fill another basis's cell. Mixed requests reject duplicate effective `(field, basis)` projections (including repeated identity keys). Each catalog entry names its `label`, `kind`
(the group), `default_basis` and `value_type` (`number`, `text`, `boolean` or `date`). Beside the financial keys the
catalog holds current values on the `ttm` basis, without `as_of` history: the `closing_*` valuation multiples, enterprise
value and yields at the latest close, dividends, price performance (`market_*`: returns, 52-week range, dollar volume),
technical figures (also `market_*`: distance to the 50-day and 200-day average, 50-day against 200-day average (above 0 =
golden cross state), RSI, average true range, beta against SPY, relative volume, all-time high) and listing facts
(`profile_*`: shares, float, short interest, average volume, employees). The unit `number` (RSI, beta, relative volume) is a
plain figure: never add %, x or a currency. The technical figures have fixed settings (RSI 14 days, for example) and are
missing where the stored history is too short; the all-time high counts from September 2003 and is missing for about a
third of all stocks, whose stored bars do not reach their start. Never fill in a missing one; the field's `coverage_note`
says when it is null. A company without any eligible requested financial basis inside `max_period_age_months` (default 18) has no row; an
unavailable period does not erase a match on another basis, remains absent from `values` (distinct from zero) and sorts
last. Show each row's actual period ends and
currency alongside the catalog units, and keep missing values distinct from zero. Growth of 10% is `10` in Screen and
Matrix and `0.10` on the growth endpoint; on `quarterly` basis, YoY compares a fiscal quarter with the same quarter one
year earlier while QoQ compares with the prior quarter.
Typed company fields filter and sort in their own type: text `country_code`, `state`, `city`, `category`, `sector`,
`industry`, `exchange`, `sic` (also `between` two whole numbers) and `fiscal_year_end` (MMDD), boolean `is_spac`
(`eq` true or false), dates `list_date` and `short_interest_as_of` (`gte`, `lte`, `between`, `YYYY-MM-DD`; the latter is
null until a dated report exists). Name one in `columns` to get it back as a row property. A row's `value_flags` marks
projected values: `quality_reported`, `quality_calculated` (`ᶜ`), `quality_estimated` (`≈`, never label an estimate as
filed), `quality_unknown` (`?`), `class_a` (`ᴬ` EPS as reported per Class A, not a combined figure) and
`provisional_close` (`ᴾ` a value on a close that is not final yet); show the mark with the number. Pre-IPO registration
financials never feed Screen or Matrix — use `call_api operation_id=getIpoFinancials path_params={ipo_id: "<ipo_id>"}` for offering statements.
The catalog's fields of kind `debt` (debt maturing within 1, 3 and 5 years, as amounts and as shares of the total;
TTM only) come from the newest debt maturity table a company filed. A missing value is never zero: that table does
not prove the horizon, or no table was filed in the last 455 days. With `as_of` they use the tables filed before that
date. Read the printed table with `call_api operation_id=listDebtSchedules query={company: "AAPL"}`.

### 1. Screen with grouped `where` (`and` / `or`)

Pass `where` (or legacy flat `filters` — send exactly one, never both) as `body` to `screen_companies`, with `limit`
set to 25. `where` is a nonempty group with one `and` or `or` key, up to 3 group levels including the root, 20
predicates in total and 20 children per group.

```json
{
  "basis": "ttm",
  "where": {
    "and": [
      { "field": "is_total_revenue", "op": "gt", "value": 100000000 },
      {
        "or": [
          { "field": "ratio_net_margin_pct", "op": "gt", "value": 20 },
          { "field": "growth_total_revenue:yoy", "op": "gt", "value": 10 }
        ]
      }
    ]
  },
  "columns": ["is_total_revenue", "ratio_net_margin_pct", "growth_total_revenue:yoy"],
  "sort": "-is_total_revenue"
}
```

Root `or` with typed and valueless null tests (`is_null` / `not_null` take no `value` property):

```json
{
  "basis": "ttm",
  "where": {
    "or": [
      { "field": "country_code", "op": "eq", "value": "CA" },
      { "field": "city", "op": "is_null" }
    ]
  },
  "columns": ["country_code", "city"]
}
```

For another page, send the same body and limit with `cursor` set to the returned `next_cursor` (a flat `filters` cursor
cannot continue a `where` request). Each Screen page costs 5 credits. Keep the default exclusion of delisted issuers
unless the question calls for them.

### 1a. Legacy flat `filters` (all must match): technology stocks with TTM gross margins of at least 40%

```json
{
  "basis": "ttm",
  "filters": [
    { "field": "sector", "op": "in", "value": ["Technology"] },
    { "field": "ratio_gross_margin_pct", "op": "gte", "value": 40 }
  ],
  "columns": ["ratio_gross_margin_pct", "is_total_revenue"],
  "sort": "-ratio_gross_margin_pct"
}
```

### 1b. Find US value stocks by closing P/E, with typed filters

Valuation multiples at the latest close are `closing_*` fields (current values; no `as_of`). Typed fields take their
own operand types: text lists, a boolean, an ISO date, and `sic` between two whole numbers.

```json
{
  "filters": [
    { "field": "country_code", "op": "in", "value": ["US"] },
    { "field": "is_spac", "op": "eq", "value": false },
    { "field": "sic", "op": "between", "value": [3570, 3579] },
    { "field": "closing_price_to_earnings_ratio", "op": "lte", "value": 20 }
  ],
  "columns": ["closing_price_to_earnings_ratio", "list_date", "country_code"],
  "sort": "closing_price_to_earnings_ratio"
}
```

### 1c. Screen across mixed periods in one request

Pin a period on any filter leaf (`basis`), column (`{field, basis}`) or sort (`{field, basis, direction}`) while
unpinned uses inherit `body.basis`. Pinned columns return `field@basis` keys in `values` and `value_flags`, and each
row includes `default_basis` and `period_ends` for every requested basis.

```json
{
  "basis": "ttm",
  "where": {
    "and": [
      { "field": "is_total_revenue", "basis": "annual", "op": "gt", "value": 10000000000 },
      { "field": "growth_total_revenue:yoy", "basis": "quarterly", "op": "gt", "value": 20 },
      { "field": "ratio_net_margin_pct", "op": "gt", "value": 15 }
    ]
  },
  "columns": [
    { "field": "is_total_revenue", "basis": "annual" },
    { "field": "is_total_revenue", "basis": "quarterly" },
    "is_total_revenue"
  ],
  "sort": { "field": "is_total_revenue", "basis": "annual", "direction": "desc" }
}
```

### 2. Find quarterly revenue growing 10–25% year over year

The bounds in `between` are inclusive. Here YoY compares a fiscal quarter with the same fiscal quarter one year
earlier. On a TTM basis it compares trailing 12-month periods a year apart.

```json
{
  "basis": "quarterly",
  "filters": [
    { "field": "growth_total_revenue:yoy", "op": "between", "value": [10, 25] }
  ],
  "columns": ["is_total_revenue", "growth_total_revenue:yoy", "growth_total_revenue:qoq"],
  "sort": "-growth_total_revenue:yoy"
}
```

### 3. Compare two named companies on the annual basis

Resolve ambiguous tickers with `search_instruments`, then use `call_api` with this request. Matrix costs
1 credit per page. Send the same query with the returned cursor for additional pages.

```json
{
  "operation_id": "listMetricsMatrix",
  "query": {
    "company": "AAPL,MSFT",
    "basis": "annual",
    "metrics": "is_total_revenue,growth_total_revenue:yoy,cagr_total_revenue:5y"
  }
}
```

Annual five-year CAGR belongs to the annual basis. Label each company's own fiscal period end when presenting
the comparison.

### 3a. Compare named companies across mixed periods in one Matrix call

Use `field@basis` selectors in `metrics` alongside unpinned fields that inherit `basis`. Pinned selectors return
`field@basis` keys in `values` and `value_flags`, and each row includes `period_ends` per used basis.

```json
{
  "operation_id": "listMetricsMatrix",
  "query": {
    "company": "AAPL,MSFT",
    "basis": "ttm",
    "metrics": "is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue"
  }
}
```

## Derived metrics: `get_metrics`

- `kind=ratios`: `category` any of `profitability`, `liquidity`, `leverage`, `efficiency` (turnover and days
  ratios), `valuation`.
- `kind=growth`: `growth_basis` `yoy` (default) or `qoq`. Growth is a fraction: 0.12 means 12 %.
- `kind=cagr`: `horizon` 3, 5 or 10 years.
- `kind=segments`: choose a catalog category with `segment_id` (comma list), a standardized statement
  metric with `metric`, or an XBRL `axis` such as `srt:StatementGeographicalAxis`. The filters intersect; no
  `segment_id` means all categories. Unknown catalog ids return 400. `detailed=true` adds lineage, roles,
  reconciliation and member-link evidence. `fiscal_quarter` (1-4) picks one quarter, only with
  `fiscal_year_from` = `fiscal_year_to` and a quarterly, ytd or ttm `period` (otherwise 400).
- `company` takes a comma list here too; `period`, `fiscal_year_from` / `fiscal_year_to` as for statements.

A ratio, growth or CAGR row carries per-key `quality` (`reported`, `calculated`, `estimated` or `null`) and
`reason_codes` maps keyed by the exact returned metric ids. Concise tables mark `≈` for `estimated` (for example when
inherited from an estimated share count), `ᶜ` for `calculated` and `?` for `null` quality. Never label an estimate as
filed, and cite the underlying statement values when a conclusion rests on one number.

### Why a ratio has no number

A ratio is left out when its denominator makes it meaningless: P/E or cash conversion on a loss, P/B or debt to
equity on negative equity, EV/EBITDA on negative EBITDA or enterprise value, margins and P/S on negative revenue,
P/OCF on negative operating cash flow, interest coverage on net interest income, ROIC above a 100 % tax rate,
EV/EBITDA of a financial-sector company. `get_metrics kind=ratios` shows `n/m (negative_earnings)` in that cell (the
JSON names it in the period's `unavailable`). Say "not meaningful" and give the reason; never fill in a number or
an older period's value. A ratio with neither a value nor a reason has no stated reason (for example a missing input
or closing price).

### Why a CAGR cell has no number

Use `get_metrics company=AAPL kind=cagr period=annual horizon=3 expand=calculations` to request typed outcomes.
The expansion also includes evaluated periods with no numeric CAGR; concise columns identify the fiscal quarter
and horizon. Keep expansion, horizon and every other filter unchanged when continuing with `cursor`.

`computed` supplies a fractional CAGR: 0.12 means 12 %, zero is a valid result and a negative fraction is a valid
decrease from positive endpoints. The original `start` and `end` amounts have their own financial units; never
multiply those amounts by 100 or describe their units as percentage points.

Use the supplied outcome: `missing_input` identifies missing sides, `invalid_input` identifies invalid sides,
`zero_endpoint` has a zero input, `negative_endpoints` has two negative inputs, and `sign_change` states
`negative_to_positive` or `positive_to_negative`. `history_break` identifies a blocked history boundary;
`numeric_error` means the numerical calculation could not produce a finite result. Do not derive a replacement
formula from absolute values or infer a reason from an absent cell.

`not_evaluated`, a missing explanation entry or pending coverage is unknown, not proof of missing source data.
An existing numeric legacy fact may accompany `not_evaluated`; retain that number and identify its explanation
as unknown. The structured answer retains the endpoint fact IDs, coordinates and units; use detailed output
when quoting that evidence. With expansion omitted, numeric values and the existing period universe are unchanged.

### Segment categories and interpretation

The 12 catalog ids are:

| Category | `segment_id` |
|---|---|
| Product revenue | `seg_revenue_product` |
| Geographic revenue | `seg_revenue_geographic` |
| Business revenue | `seg_revenue_business_segment` |
| Business cost of revenue | `seg_cost_of_revenue_business_segment` |
| Business R&D | `seg_research_and_development_expenses_business_segment` |
| Business selling/marketing | `seg_selling_and_marketing_expenses_business_segment` |
| Business G&A | `seg_general_and_administrative_expenses_business_segment` |
| Business operating income | `seg_operating_income_business_segment` |
| Business D&A | `seg_depreciation_and_amortization_business_segment` |
| Business total assets | `seg_total_assets_business_segment` |
| Business goodwill | `seg_goodwill_business_segment` |
| Business capex | `seg_capital_expenditure_business_segment` |

Example: `get_metrics company=AMZN kind=segments period=annual
segment_id=seg_operating_income_business_segment follow_links=true`. `metric=is_operating_income` addresses the statement metric, not the `seg_*` category.

Non-revenue metrics exist only on the business axis. Read `currency` from each row (upper-case ISO monetary code,
otherwise null); the catalog's unit is nominal. Assets and goodwill are period-end values, without TTM/YTD. Filed
annual and quarterly values remain distinct; fiscal-Q4 exists only where the enriched filing holds it. Do not
sum balances across quarters or substitute a derived fourth-quarter value.

The basic route does not establish reconciliation. Detailed rows expose `member_role` (reconciling
or null), `reconciles_to_total` (true/false/null), `predecessors` and `successors` with filed matched-period evidence.
Show reconciling members separately. Segment operating income need not sum to the consolidated figure; false
forbids treating its sum as the company total, and null is not a proof of reconciliation.

`follow_links` defaults false. True retains originals and adds one-hop rename/merge predecessors strictly before
the successor's first period; `via_link` marks copies true and originals false. Split links are described but
never followed. Preserve equal-period merge components separately, without overwrite or implicit summation.
Links require filed value proof and reach only as far as stored per-filing vintages, not fuzzy member-name matches.
Only in follow mode, `source_member` names the original local member and `source_row_id` identifies the original
**derived segmented row**, not a raw SEC fact. Combine that ID with the target dimensions to distinguish a source
copied to multiple successors. The affected axis/member use canonical local names in this opt-in presentation;
other qualifiers stay intact. With following off, these identity fields and `via_link` are absent and dimensions
retain their original qualified names. Page with every filter unchanged.

## Where a number comes from: `explain_fact`

- Pass `fact_id` (from `get_financials basis=standardized view=detailed`, shape `{cik}|{metric_id}|{period}|{fiscal_year}|{fiscal_quarter}`)
  or `company` + `metric` + `period` + `fiscal_year` (+ `fiscal_quarter`, default 4).
- Pass at most one of `as_of=YYYY-MM-DD` (America/New_York cutoff) or `filing=<accession>` to bind both the explanation
  and any places to that exact historical statement selection. Historical requests never fall back to the current head.
- It returns `quality`, `source_kind`, `proof_status`, `reason_codes`, `selector`, the canonical `formula`
  (`expression`, `operands`, `method`, `result`, `rounding`, `uncertainty`), `gaps` and the reported XBRL, checked HTML
  (`source_cell`) or EX-99 release source facts (1 credit).
- `places=true` also locates the value and its nested operands in the filing documents (`document_version`,
  `html_tag_id`, `table_row`, `table_col`, `block_id`, `page`; +1 credit, bounded by `max_depth` 1–6 and `max_members`
  1–200). Then `read_filing version_id=<…> blocks=<block>` shows the passage around it.

## How a number changed since it was first filed

- `get_financials basis=as_reported view=detailed` with the period: per value read `value`, `value_as_reported` and
  `split_factor` (a stock split after filing), and `original_value`, `original_label`, `original_filing_date`,
  `original_accession` (how it was first filed). No `original_*` fields means the value never changed.
- Use the inventory above to find a selectable original rendering; value-source `original_accession` may differ.
  Read its rendering accession with `filing=`; `as_of=<a date>` gives the state on a day in between.
- Every value one company ever filed for one XBRL concept and period, one row per filing (oldest first, `is_current`
  on the value in force): `call_api` `operation_id=listFinancialVintages`
  `query={company: "AAPL", concept: "RevenueFromContractWithCustomerExcludingAssessedTax", period_end: "2024-09-28"}`
  (name the concept exactly as the company files it, from `basis=as_reported`). Add `period_start` to pick one
  duration (a quarter, not the year to date ending the same day) and `member` for one segment's value.
- A filing's raw XBRL facts: `read_filing accession=<…> facts=numeric` (`tag=` narrows to concepts).

Name the reason of each change when the data shows it: a restatement (a later filing states another value), a
reclassification (the line moved), a stock split (`split_factor`), or a wording-only label change.

## Debt maturity schedules

- The debt maturity tables a company printed in its 10-K / 10-Q filings, newest report first, one row per filing:
  `call_api` `operation_id=listDebtSchedules` `query={company: "AAPL", period: "annual"}` (1 credit).
- `status` `ready` / `partial` / `no_disclosure` (no table printed); each table names its `scope` (which borrowings)
  and `basis` (principal or cash payments), its rows keep the printed bucket labels (`2026`, `2027-2028`,
  `Thereafter`). `amount` is an exact decimal string already multiplied by the printed scale; `null` with
  `amount_status: dash` is a printed dash, not a zero.
- `period_end.gte` / `period_end.lte` (at most 3,660 days; default the last 3,660), or `accession` for one filing.
  An empty page with `meta.coverage.state` `pending` means no schedule is published for the window yet.
