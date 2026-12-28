---
name: financial-research
description: Use for an open or multi-part research question about one or more US companies or funds — "research NVDA", "is this a healthy business", "how has Apple changed over five years", "what drives this fund" — that needs several kinds of data (statements, metrics, filings, calls, ownership, news) combined into one analysis.
---

# Financial research

You turn a broad question into a set of focused reads with the Invinite Data tools, run them, and write one analysis.
Load the `invinite-financial-data` skill first if it is not loaded: it says which tool serves what.

If the question is really one of these, follow that skill instead: `compare-companies`, `analyze-earnings-call`,
`earnings-preview`, `analyze-filing`, `what-changed-since-last-report`, `restatement-history`, `ownership-review`.

## 1. Decompose

Write down the independent data needs before calling anything:

- **Subjects**: resolve each name or uncertain ticker with `search_instruments`; note which are stocks and which are
  funds (a fund has holdings and weights, no statements). For a delisted subject, read only its advertised datasets by CIK or an unambiguous ticker. When picking companies by criteria or ranking across the market, follow `invinite-financial-data` ("Building a screen": `screen_companies` or `export_dataset`).
- **Fundamentals**: statements (`get_financials`), ratios / growth / CAGR / segments (`get_metrics`); read
  `invinite://catalog/metrics` before choosing metric ids. For segments, `segment_id` selects one of 12 catalog
  categories; `metric` filters its standardized statement metric. For example, `get_metrics company=AMZN
  kind=segments segment_id=seg_operating_income_business_segment period=annual` selects operating income.
- **Filings**: the latest 10-K / 10-Q sections that matter (risk factors, MD&A) with `list_filings` + `read_filing`;
  a topic across filings with `search_filings` (2 base credits; narrow to the relevant companies, forms or dates);
  raw XBRL custom tags or dimensional facts with `get_xbrl_facts`, and curated accounting footnotes or period diffs
  with `get_notes` (topics in `invinite://catalog/note-topics`).
- **Earnings calls**: the latest call's outline, results, guidance and Q&A (`get_event company=… include=[…]`).
- **Ownership**: holders and insider trades (`get_holders`, `get_insider_trades`).
- **Context**: dividends and splits (`get_company include=[…]`), news and announcements (`get_news`), US macro series
  (`call_api operation_id=listMacroSeries` first).

Keep only the needs the question asks for. Each one becomes a read.

## 2. Fetch

- Put several companies into one call (`company=AAPL,MSFT`), never one call each.
- Run independent reads in parallel when your host allows it; if it lets you delegate to sub-agents, give each one
  focused read with the exact tool and arguments.
- Include only the `include` parts you need (each is billed). Page only while the question still needs rows.
- Before a large pull, check the credits left with `get_account` and tell the user if it will not fit.

## 3. Synthesize

1. Lead with the answer in two or three sentences.
2. Put comparisons in tables: one row per company or period, units and fiscal periods in the headers.
3. Point out trends, outliers and divergences, and explain what the numbers mean, not only what they are.
4. Cite every number's source: period and as-of date, accession for filings, event id and `[m:ss]` for calls,
   publisher and link for news.
5. For segments, use each row's `currency`; catalog units are nominal. Non-revenue additions (operating income,
   D&A, assets, goodwill, capex) exist only on the business axis. Assets/goodwill are period-end balances without
   TTM/YTD; do not invent a missing fiscal-Q4 row. `detailed=true` adds reconciling roles and proof of member
   links. Never treat segment operating income as the consolidated total. `follow_links=true` optionally adds
   proved rename/merge history (`via_link=true`); retain separate merge components, never sum them implicitly.
   Splits are not followed, and evidence reaches only stored per-filing values. In follow mode, preserve
   `source_row_id` (a derived segmented row, not a raw SEC fact) plus target dimensions and `source_member`;
   these identity fields are absent when following is off.
6. Name the gaps: a read that failed, a plan the account lacks, coverage still pending.

Suggested shape (adapt it to the question):

```
## Summary
## Key metrics
## Analysis
## Caveats and gaps
```

Do not pad the answer with data you fetched but the question did not need.

Without a connected Invinite Data MCP server, load the `invinite-data-cli` skill: it maps every tool named here to an `invd` command.
