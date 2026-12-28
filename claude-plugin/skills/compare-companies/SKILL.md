---
name: compare-companies
description: Use when the user wants two or more companies side by side — "compare AAPL, MSFT and GOOGL", "who has better margins", "which is growing faster", peer or competitor comparisons on growth, profitability, cash flow, balance sheet or valuation.
---

# Compare companies

1. **Resolve** every name or uncertain ticker with `search_instruments`. Only stocks have statements: if one of them
   is a fund, say so and compare it separately (`get_fund`). To find peer companies by criteria or ranking first, see
   `invinite-financial-data` ("Building a screen": `screen_companies` or `export_dataset`).
2. **Read the metric catalog** (`invinite://catalog/metrics`) before choosing metric ids.
3. **Fetch, all companies in one call each** (run them in parallel when your host allows):
   - the snapshot: `get_financials company=AAPL,MSFT,GOOGL fiscal_year=2025` (or `limit=1` for each company's latest
     annual period);
   - margins and returns: `get_metrics company=AAPL,MSFT,GOOGL kind=ratios category=profitability,valuation`;
   - growth: `get_metrics company=AAPL,MSFT,GOOGL kind=growth`, and `kind=cagr horizon=5` for the longer trend;
   - optional: `get_company company=AAPL` (one company per call) for sector and description, `get_metrics
     kind=segments` when the business mix matters. Use `segment_id=seg_operating_income_business_segment`
     for operating income or `segment_id=seg_total_assets_business_segment` for assets; `metric` still filters the
     standardized metric id. The catalog lists all 12 segment categories.
4. **Present one table**: revenue, revenue growth, operating margin, net margin, free cash flow, net debt (and the
   valuation ratios when asked), one column per company, units and fiscal period in the headers.
5. **Then three to five sentences** on what separates them: the material strengths, weaknesses and the data's limits.

Rules:

- Fiscal years end in different months: label each company's period end and say when the years do not line up.
- Never mix annual and quarterly values without labelling them; use the same `period` for every company.
- Growth units differ by tool. Worked conversion for revenue that grew 10%: the growth endpoint
  (`get_metrics kind=growth`) returns `0.10`, a fraction; `screen_companies` and Matrix
  (`call_api operation_id=listMetricsMatrix`) return `10`, in percentage points. Multiply a growth-endpoint fraction by 100
  to compare it with Screen or Matrix, and divide a Screen or Matrix value by 100 for the fraction. A screen filter
  `{"field": "growth_total_revenue:yoy", "op": "gt", "value": 10}` means more than 10% growth, not 1,000%.
- For a latest-values comparison of named companies, use Matrix (`call_api operation_id=listMetricsMatrix`). You can keep one
  shared `basis` or compare mixed periods side by side in one call using `field@basis` pins in `metrics` (for example
  `basis=ttm` with `metrics="is_total_revenue@annual,is_total_revenue@quarterly,is_total_revenue"`). On mixed rows,
  label each basis's own date from `period_ends` (never fill an unavailable basis with another basis's date or value),
  keep missing values distinct from zero, and load the `invinite-financial-data` skill for full Screen and Matrix
  examples.
- Valuation at today's price (`closing_*` Matrix fields) is a current value on the TTM basis, while `ratio_*` valuation
  ratios belong to a fiscal period's close: never mix the two in one column. Show a row's `value_flags` with the number
  (`class_a`: EPS as reported per Class A; `provisional_close`: a close that is not final yet).
- Name the period and as-of date of every number, and any company whose data is missing or still pending.

- Compare each segment row's `currency`, not the catalog's nominal unit. New non-revenue measures (operating income,
  D&A, assets, goodwill, capex) exist only on the business axis; do not equate different filers' segment definitions.
- Assets/goodwill are period-end balances without TTM/YTD. Keep filed annual/quarterly values and their dates;
  do not sum quarters or invent a missing fiscal-Q4 row.
- `detailed=true` exposes `member_role`, `reconciles_to_total` and predecessor/successor proof. Keep reconciling
  members apart and do not sum a measure whose reconciliation is false; without `detailed=true` a row does not say whether it reconciles.
- `follow_links=true` retains originals and adds one-hop proved rename/merge history, marked `via_link=true`.
  Preserve all merge components separately; never collapse equal-period rows into an implicit total. Splits are
  listed in detailed evidence but never followed. Stored per-filing vintage coverage limits how far proof reaches.
- In follow mode, key rows by `source_row_id` plus target dimensions. `source_member` retains the original member;
  the ID is a derived segmented row, not a raw SEC fact. Both identity fields are absent when following is off.
- For company-specific disclosures or custom tags not in standardized metrics (such as digital-asset holdings, debt
  covenants or accounting policy differences), use `get_xbrl_facts` and `get_notes` per company, and note when filers
  use different custom concepts or definitions.

Without a connected Invinite Data MCP server, load the `invinite-data-cli` skill: it maps every tool named here to an `invd` command.
