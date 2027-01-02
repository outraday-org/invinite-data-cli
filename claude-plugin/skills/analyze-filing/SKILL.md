---
name: analyze-filing
description: Use when the user wants an SEC filing read and explained — a 10-K, 10-Q, 8-K, S-1 or proxy — its risk factors, MD&A, business description or a specific item, what is new versus the prior year, or evidence from it with exact citations.
---

# Analyze an SEC filing

1. **Find the filing.** `list_filings company=AAPL form=10-K limit=2` gives the newest and the prior one. A filer
   without a ticker is found by `search_instruments type=["filer"]` and listed by its CIK.
2. **Open its outline.** `read_filing accession=…` returns the documents and sections.
3. **Read only what the question needs**: `read_filing accession=… section=1A` (risk factors), `7` (MD&A), `1`
   (business), `8` (statements). A long answer comes in pages: the answer names the call with the `cursor`.
4. **A topic across filings**: `search_filings q="…" company=AAPL form=10-K`; then `read_filing` at a hit with
   `section=b120-b160 (from the hit block on)` of the same accession and document. The search may cover only a part of
   the market: a first line says so, and a company that is not held is read with `list_filings` and `read_filing`.
5. **Write**: form, filing date and period, then the findings, each with its section and block id, then what the filing
   does not say.

## Risk factors and what changed

- `read_filing accession=… section=1A view="headings"` on this and the prior year lists every risk with its block
  range and text length. New and missing captions, and the same caption with another length, are the candidates.
- Read only those ranges, several in one call: `section=b250-b259,b505-b511`. An equal length does not prove equal text:
  say that the comparison is by heading.
- Flag which risks are new, removed or materially reworded, and cite the block ids of both filings.

## Rules

- Separate what the filing states from your interpretation.
- Forms 3 / 4 / 5, 144, 13D / 13G, 13F and N-PORT come as rows from `read_filing`; say the figures are as filed.
- Flag a section or filing that is not held (the answer gives the EDGAR link) instead of inferring its content.

Without a connected Invinite Data MCP server, load the `invinite-data-cli` skill: it maps every tool named here to an `invd` command.
