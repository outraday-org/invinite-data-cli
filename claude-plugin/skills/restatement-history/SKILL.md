---
name: restatement-history
description: Use when the user wants to check a reported number — how revenue, EPS or another figure was first filed, whether it was later restated, reclassified or split-adjusted, what was known on a given date, or where exactly the value comes from.
---

# Restatement history of a number

Name the line(s) to check: the one the user gave, else revenue, net income and diluted EPS. Name the period: a fiscal
year (`period=annual`), or a quarter (`period=quarterly fiscal_quarter=…`; `fiscal_quarter` alone is refused).

1. **How it is served today and how it was first filed**:
   `get_financials company=AAPL basis=as_reported view=detailed fiscal_year=2023 period=annual`. Add `metrics=<concept>,…` for the
   lines to check. Per value read (a field that is not there is null):
   - `value`, and `value_as_reported` with `split_factor` (a stock split after the filing);
   - `original_value`, `original_label`, `original_filing_date`, `original_accession`: how it was first filed;
   - `source.accession` and `source.restated` on the period identify its statement source and restatement status.
   When a consolidated fact includes `original_*` fields, use them to compare with the first filed value.
   For a printed breakdown, take the row from `member_facts` using its `key` and `dimensions`. Use that row's own
   `accession` and `html_tag_id` to cite its source cell where available. For a derived value, `formula` says
   how it was calculated. As-reported summary also includes `member_facts`. Presentation shows the breakdown in filed order,
   with stable row keys and source cells on valued nodes where available.
2. **Find selectable renderings**: discover `listFinancialFilings` with `search_endpoints`, then
   `call_api operation_id=listFinancialFilings query={company: "AAPL", basis: "as_reported",
   statement: "income-statement", period: "annual"}` (1 credit per page). Follow every cursor with unchanged
   scope and retain partial/pending coverage. This lists stored renderings including superseded history, independently
   of table dates and selected filing. Read a returned accession unchanged with `get_financials filing=<accession>`.
   Its comparison periods and derived figures belong to that rendering; `reported_only` controls derived values.
   A cited source or `original_accession` can differ from the rendering accession and does not prove membership.
   `as_of=<date>` instead selects the latest rendering of each period known by that New York day, possibly across
   filings. Optional value filters can still leave a selected rendering's display empty. For a printed breakdown,
   compare the same `key` across inventory renderings.
3. **Every filing that stated it** (one XBRL concept and period, oldest first, `is_current` on the value in force):
   `call_api operation_id=listFinancialVintages query={company: "AAPL", concept:
   "RevenueFromContractWithCustomerExcludingAssessedTax", period_end: "2023-09-30"}` (the concept exactly as filed,
   from step 1). Add `period_start` for one quarter rather than the year to date, `member` for one segment.
4. **A standardized metric's lineage**: `explain_fact company=AAPL metric=is_total_revenue fiscal_year=2023` (formula
   and source facts); `places=true` locates it in the filing document (1 more credit).
5. **Raw XBRL history and footnote changes**: for a custom tag, dimensional breakdown or footnote figure outside the
   main statements, use `get_xbrl_facts` with `select=all` (or `as_of=<date>`) to see every filing's stated value; to
   check whether an accounting policy or disclosure wording changed between filings, use `get_notes` with `note_id` and
   `diff=true`.

## Present it

One table: line | first filed (value, label, date, accession) | today (value, accession) | change and why.

- The reason, from the data: a **restatement** (a later filing states another value), a **reclassification** (the
  line moved or was regrouped), a **stock split** (`split_factor`), or a **label change** only.
- Cite the accessions; say which values were derived by Invinite rather than filed.

Without a connected Invinite Data MCP server, load the `invinite-data-cli` skill: it maps every tool named here to an `invd` command.
