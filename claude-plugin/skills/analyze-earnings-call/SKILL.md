---
name: analyze-earnings-call
description: Use when the user asks about a company's earnings call that already happened — how the quarter went, what management guided, what analysts pushed on — for the latest call or a named fiscal quarter, with quoted evidence.
---

# Analyze an earnings call

1. **Read the call in one go.** `get_event company=AAPL include=["guidance","qa"]` is the latest call with its
   outlook and the analyst questions; `get_event company=AAPL fiscal_year=2026 fiscal_quarter=3 include=["guidance"]`
   reads a named quarter. No first call is needed.
2. **More only if the question needs it**: `press_release` (the reported figures), `participants` (names and firms),
   `include=["transcript"]` (every turn with its speaker; a long call comes in two pages, the second by the `cursor` the
   answer names). Where the transcript is offered as a file, save that file instead of copying the text.
3. **One exact passage**: `search_transcripts event_id=… q="…"`, cheaper than the whole transcript. It also
   finds investor documents when no call is named.
4. **Write**: the results against what was guided before, each guidance item with its value, unit, period and basis, the
   themes of the Q&A and where management did not answer.

## Evidence

- Every quote carries its speaker.
- Separate what was said from your interpretation; cite the event id.
- Flag what is missing (no press release, no guidance extracted) instead of inferring it.

Without a connected Invinite Data MCP server, load the `invinite-data-cli` skill: it maps every tool named here to an `invd` command.
