---
name: analyze-filing
description: Use when the user wants an SEC filing read and explained — a 10-K, 10-Q, 8-K, S-1 or proxy — its risk factors, MD&A, business description or a specific item, what is new versus the prior year, or evidence from it with exact citations.
---

# Analyze an SEC filing

1. **Find the filing.** Resolve the company (`search_instruments`; `scope=filers` for a filer without a listing),
   then `list_filings symbol=AAPL form=10-K limit=2` for the newest and the prior one (8-K: add `items=2.02` or the
   item the question is about). A filer without a listing (a pre-IPO S-1) takes its CIK or its proposed ticker as
   `symbol`; a filing filed in the last few days with no known filer: `list_filings form=S-1` without `symbol`. Keep
   the accession numbers.
2. **Open its outline.** `read_filing accession=<newest>` returns the documents, the section outline and the
   `version_id`. Read `invinite://catalog/sections` when you need the section ids of a form.
3. **Read only the sections the question needs** (normally risk factors `1A`, MD&A `7`, business `1`, the financial
   statements `8`): `read_filing version_id=<…> section=1A`. A long passage comes in pages
   (`state: "partial"`): follow `truncation.retry` until an answer is `complete`. A section the outline does not have: read by `pages=`.
4. **A topic across filings** (not one known filing): `search_filings q="<words>" symbol=AAPL form=10-K item=1A` —
   2 base credits per call; narrow by company, form or dates for more relevant passages.
5. **Write the analysis**: the form, filing date and period; then the material findings, each with its section and
   block id; then what the filing does not say.

## Risk factors and what changed

- Compare by headings first: `read_filing accession=<…> section=1A view=headings` on the newest and on the prior
  year's filing lists every risk with its block range and text length. New and missing captions, and the same caption
  with another length, are the candidates.
- Then read only those ranges, several per call and from both filings: `read_filing version_id=<…>
  blocks=b250-b259,b505-b511`. An equal length does not prove equal text, and the captions are recognized by their
  form: say that the comparison is by heading, not word by word.
- Group the risks by theme, one sentence each, and flag which are **new**, **removed** or **materially reworded**
  against the prior year. Cite the block ids of both versions.

## Rules

- Separate what the filing states from your interpretation.
- Cite every finding with form, filing date, accession number, document `version_id` and block id (and the page when
  shown).
- Numbers from the financial statements: prefer `get_financials` (or `get_xbrl_facts` for custom tags, raw
  dimensions or a single filing's raw XBRL facts) over reading tables as text, and say which you used.
- Accounting footnotes (debt, leases, taxes, crypto assets, accounting policies, going concern): use `get_notes` by
  `topic` (catalog: `invinite://catalog/note-topics`) to list notes, read one `note_id` (page long notes with
  `piece_from`), and compare against the prior period with `diff=true`. Keep `read_filing` for non-note sections such
  as Item 1A (risk factors) and Item 7 (MD&A).
- Flag a missing section, an unavailable period or a document not yet in the store (give the EDGAR link) instead of
  inferring its content.

Without a connected Invinite Data MCP server, load the `invinite-data-cli` skill: it maps every tool named here to an `invd` command.
