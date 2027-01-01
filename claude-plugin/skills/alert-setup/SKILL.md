---
name: alert-setup
description: Use when the user wants to be notified about a company, insider trades, holder changes, IPO stages, ownership filings, proposed insider sales, a price, a macro release or a chart signal — create, test, change, pause or delete an Invinite alert, send it to an existing webhook, or read what fired.
---

# Alert setup

Read alerts, events and webhooks with `get_alerts`. Change an alert in two steps: `prepare_change` shows what would
happen and changes nothing, `apply_change` runs it once after the user approved it. Managing alerts costs no credits;
fires and deliveries cost nothing.

On a read-only connection the two change steps do not exist: say so and point the user to the Data API Dashboard.

## 1. Decide what to watch

Pick the alert `type` from the request:

| The user says                                                                  | `type`                                                    | `condition`, for example                                                                                                 |
| ------------------------------------------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| a new filing (8-K, 10-K, Form 4 …)                                             | `filing`                                                  | `{symbols: ["AAPL"], form_types: ["8-K"]}`                                                                               |
| an insider buys or sells matching shares                                       | `insider_trade`                                           | `{symbols: ["AAPL"], codes: ["P"], roles: ["officer"], min_value_usd: 10000, include_derivatives: false}`                |
| a member of Congress files a trade (STOCK Act)                                 | `politician_trade`                                        | `{symbols: ["NVDA"], politicians: ["P000197"], sides: ["purchase"], amount_gte: 15001}`                                  |
| a manager changes its holdings of a company or ETF                             | `holder_change`                                           | `{symbols: ["AAPL"], kinds: ["new", "increased"], min_change_pct: 10}` (issuer subjects required)                        |
| IPO registrations, pricing or withdrawals                                      | `ipo_stage`                                               | `{stages: ["registered", "priced", "withdrawn"]}` (omit subjects for the whole market)                                   |
| a Schedule 13D / 13G ownership filing                                          | `beneficial_ownership`                                    | `{symbols: ["AAPL"], schedule: "13G", min_percent_of_class: 5, include_amendments: true}`                                |
| a proposed insider sale in Form 144                                            | `insider_sale_notice`                                     | `{symbols: ["AAPL"], min_market_value_usd: 100000, relationships: ["Officer"]}`                                          |
| a word in filings / news / call transcripts                                    | `filing_keyword`, `news_keyword`, `earnings_call_keyword` | `{keywords: ["recall"], symbols: ["F"]}`                                                                                 |
| any news of a company                                                          | `news`                                                    | `{symbols: ["NVDA"]}`                                                                                                    |
| an earnings call event, results, a dividend, a trading halt                    | `earnings_call`, `earnings_results`, `dividend`, `halt`   | `{symbols: ["TSLA"], statuses: ["halted"]}` (halt)                                                                       |
| a fundamental metric crossing a value                                          | `fundamental_metric`                                      | `get_alerts describe="fundamental_metric"`                                                                               |
| days before an event                                                           | `event_countdown`                                         | `get_alerts describe="event_countdown"`                                                                                  |
| a price level crossed                                                          | `price`                                                   | `{symbol: "AAPL", operator: "crosses_above", level: 250}`                                                                |
| a % move                                                                       | `price_move`                                              | `{symbol: "NVDA", direction: "down", pct: 5, baseline: "prior_close"}`                                                   |
| unusual volume                                                                 | `volume_spike`                                            | `{symbol: "TSLA", mode: "relative", interval: "1h", multiple: 3, lookback_bars: 20}`                                     |
| a scheduled price note                                                         | `price_reminder`                                          | `{symbol: "bitcoin", asset_class: "crypto", frequency: "daily", time_of_day_minutes: 540, timezone: "America/New_York"}` |
| a CPI / payrolls / yield release or threshold                                  | `macro`                                                   | see "Macro rules" below                                                                                                  |
| a chart signal (RSI, MACD, moving averages) or the user's own chartlang script | `indicator`, `script`                                     | see "Chart alerts" below                                                                                                 |

- Resolve a company to its ticker first (`search_instruments`); crypto goes by its slug with `asset_class: "crypto"`.
- `get_alerts describe="TYPE"` prints that type's fields and one example (`describe="types"` lists the types); use it
  for any type not shown above.
- Check the room left: `get_alerts` shows the alerts the user has. Alerts need a paid plan, some types a higher one:
  a refusal names the plan, tell the user.
- `prepare_change` runs every check of a new alert and writes nothing, so its answer is what you may promise.

### When a new 10-Q / 10-K fires

`earnings_results` and `fundamental_metric` take an optional `financials_stage`:

- `key_numbers` (default): as soon as every value the alert reads is stored from the report. A rule on a ratio or growth rate
  waits for the full calculation by itself. After a 10-K, `earnings_results` waits when the fourth quarter is not stored yet.
- `complete`: once everything is calculated. Choose it when the user, or what the alert starts, then reads ratios, growth or TTM.

One message per report either way; never promise a time. The results 8-K is separate: `report_kinds: ["preliminary", "final"]`
gives one message for it and one for the 10-Q / 10-K, and `financials_stage` needs `final` in the list. `report_kind` in the event
is `final` for both stages.

The event of both types carries `reason.details.url`, the filing the numbers come from: our stored copy, else its page on SEC. It
can be absent: then find the filing with `list_filings`, never guess a link. A `filing` alert links SEC at stage `detected` (no copy
exists yet) and our copy, else SEC, at `processed`.

### Filing-event details

- All types cap combined `ciks` and
  `symbols` at 100; holder changes require at least one issuer subject. Never put manager CIKs in that subject list:
  use `managers` instead. An ETF series is matched by its own ticker, not its trust's CIK.
- Insider `sides` means market trades only: `buy` is a purchase (code P), `sell` a sale (code S). For gifts, grants,
  option exercises or tax withholding use `codes` (`G`, `A`, `M`, `F`) without `sides`; a side with a code it can
  never match is refused. All row filters must match the same transaction.
  Value is absolute shares × price; unknown price cannot meet a threshold. Derivatives default off. A `filing`
  alert with `form_categories: ["insider_trade"]` only announces Form 3/4/5 arrival.
- `politician_trade` matches each trade row of a Periodic Transaction Report: the subject is the company (a row of
  an asset with no company, such as a bond or a private fund, matches only an alert without subjects), conditions are `politicians` (bioguide
  ids), `sides`, `owners` (self, spouse, ...) and `amount_gte` (the low end of the filed range). Amounts are filed ranges; filings come up to 45 days after the trade.
- Ownership amendments default on. For `crossing: "up" | "down"`, supply `min_percent_of_class`; crossing requires
  a known matched prior for the same reporting person/class. Downward crossing replaces the ordinary minimum.
  Co-owners are never summed. A Form 144 notice describes an intention, not an executed trade. The predecessor in
  fired details (`supersedes_accession`, `replaces_accession`) may be a stated or registry filing the API does not
  serve as a 13D / 13G or Form 144 row (no previous percent then).
- IPO stages exclude trading, which remains a separate held source message. A SPAC filter needs known SPAC
  state. For an issuer without a listed symbol, use its CIK or a market-wide rule; an unresolved proposed symbol
  is not an accepted company filter. Known delisted subjects are refused.
- Read `reason.details` for the matched row/person/position or proposed-sale totals. `source.key` is the original
  transport key, including its part. Multipart insider/ownership filings fire once per alert/accession; manager
  filings may fire once per alert/issuer. Use test-send to check delivery before relying on a live source.

## 2. Decide where the events go

- **No endpoint**: skip the webhook. Every event of an alert is in `get_alerts id="alt_…"`.
- **An existing webhook**: `get_alerts` lists the ids (`whk_…`); its address is not shown to you. Put the id in the
  alert's `webhook_ids`; `get_alerts id="whk_…"` shows its deliveries.
- **A new webhook, or a new address, headers or body format of one, or a test of one**: only the user does that, in the
  Data API Dashboard, because it decides where their data goes and it shows a signing secret. Tell them, wait, then
  list the webhooks again. Never ask for the secret and never do it for them through a shell or another client.

## 3. Create the alert

`prepare_change operation_id=createAlert body={…}` with `type`, `condition`, `trigger`, `webhook_ids` (if any) and a
`client_reference_id` of your own (a repeated create with the same id returns the same alert).

- `trigger`: `mode` `once` (ends after the first fire) or `every_time`; bound it with `cooldown_seconds`,
  `max_fires`, `expires_at`, `activate_at`, `active_window`. Price alerts re-arm by `rearm` `auto` or `cross_back`
  (+ `rearm_distance_pct`). `price` and `price_move` alerts in `every_time` mode that leave them out get a 60 s
  `cooldown_seconds` and a `cross_back` re-arm at 0.1 %; send `cooldown_seconds` 0 or `rearm` `auto` to opt out.
- `metadata`: the user's own key / values, echoed in every event.

## 4. Get the user's approval, then apply

1. Tell the user the preview's `summary` and `effects` in your own words, name anything `irreversible`, and give them
   `approval_url`. It is open for five minutes.
2. Call `apply_change preview_id=PREVIEW_ID`. A host that can ask the user does so now; otherwise the answer is
   `approval_required` with the link. Wait for the user to say they approved, then call it once more. Never loop.
3. You cannot approve for the user, and nothing you send counts as their yes.
4. `approval_declined`: accept it. `preview_expired`: prepare again. `outcome_unknown`: the change was sent once; run the
   read in `error.next`, tell the user what it shows, and never prepare the same change again before that.

A test event of the new alert is its own change: `prepare_change operation_id=testAlert path_params={id: "alt_…"}`.

## 5. Report

Give the alert id and status, how the user reads the events (`get_alerts id="alt_…"` or the webhook), and that you can
pause, resume or delete it with the same two steps.

## Changing or removing

- One operation per change: `updateAlert`, `pauseAlert`, `resumeAlert`, `deleteAlert`, `testAlert`.
- An alert update is bound to what the preview saw: when the alert changed since, it is refused with `conflict` and you
  read it again.
- **Deleting an alert cannot be undone.** The preview holds the whole current object: show the user what they lose.
- Creating, changing or deleting a webhook and rotating its secret are the user's own actions, as above. So are the
  limits of the user's own customers (end users): Data API Dashboard or REST.

## Macro rules

Find the series with `get_macro`. A ten-year Treasury yield above 4 %:
`type: "macro"`, `condition: {macro_events: ["macro.released", "macro.revised"], macro_families: ["yield_curve"],
macro_threshold: {series_id: "treasury_par_y10", field: "value", operator: "gt", value: 4}}`. A CPI release only:
`macro_events: ["macro.released"], macro_series_ids: ["cpi_all_sa"]`; a payroll revision: `macro.revised` with
`payrolls_sa`. The event's id survives webhook retries; the source release has its own `source_event_id` inside
`reason.details`.

## Chart alerts

- Both types run at each bar close of `interval` on ONE instrument (`symbol`, `asset_class`; `commodity` for
  `XAUUSD` / `XAGUSD`). The shortest interval depends on the plan; `1w` and `1mo` work
  too.
- `indicator`: a built-in template (`get_alerts describe="indicator"` lists them: RSI, MACD signal, price vs a
  moving average, moving-average cross, new N-week high / low, Bollinger squeeze, ATR move; each with its
  `equivalent_condition`) as `condition.template: {key: "rsi-cross", inputs: {level: 30, direction: "below"}}`, or a
  structured condition (`lhs`, `comparator`, `rhs`, optional `filters`; `get_alerts describe="indicator"` lists the
  indicator ids, `describe="indicator:ID"` adds its parameters).
- `script`: the user's own chartlang script, by `condition.script_version_id` (`scv_…`). Uploading and compiling a
  script is a REST call, not a tool: send the user there or to the dashboard. `get_alerts describe="script"` shows their
  scripts and versions; a version with compile errors cannot be used. An alert keeps the version it was created with. While hosted scripts are switched off, these
  routes answer 503 `unavailable`: say so rather than retrying.
- Chains: a script's external series inputs are bound in `condition.series_inputs`, keyed by the input's key:
  `{kind: "ohlc", field: "hl2"}`, `{kind: "builtin_indicator", indicator_id: "rsi", series_key: "rsi", params:
{length: 14}}` or `{kind: "script_output", node_key: "n1", slot_id: "PLOT_SLOT_ID"}` with the producer in
  `condition.nodes` (`[{node_key: "n1", script_version_id: "scv_…"}]`, at most 4). The slot ids are the producer
  version's `manifest.plots[].slotId` (REST); a version's `alert_ids` are what
  `condition.alert_ids` may name.
- Pre-close: `condition.evaluation: {kind: "pre_close", offset_minutes: 15}` evaluates the forming bar 15 minutes
  before the US close and delivers only then (crypto and commodities also need `exchange`, e.g. `"NYSE"`).
- Waiting for history: an `indicator` alert on automatic support / resistance zones is not evaluated while its
  instrument has too few closed bars. It stays `active` and its `hold` names `required_bars` and `available_bars` of the
  last check. The answer to the create or the condition edit usually says so at once; `hold: null` there can also mean
  that the history was not proven yet, and the next bar close decides. Tell the user: nothing has to be changed, the
  alert starts by itself once the bars exist, which can take months on a long `interval` and a young instrument. No
  other condition waits this way, and on any status but `active` the value can be old.

## Edits

When an update sends `condition`, also send the stored `type`. A different type is refused: create a new alert instead.
Settings-only updates may omit `type`; `rearm` and `rearm_distance_pct` apply to `price`, `price_move` and
`volume_spike`, `cooldown_bars` only to `script` and `indicator`.

### Verify explicit selections

Before creating a rule, use `resolve_alert_subjects` with `inputs` (ticker or CIK identities) and the intended alert
`context.type`. It costs one credit per batch of up to 100 selections and creates no rules. People never appear as eligible subjects. Keep unknown, ambiguous and unverified identities unresolved;
never replace a CIK by an arbitrary fund series. Create and condition edits reject incompatible selections with
`invalid_parameter`, absent processing coverage with `not_covered`, and a failed verification read with `unavailable`.

Without a connected Invinite Data MCP server, load the `invinite-data-cli` skill: it maps every tool named here to an `invd` command.
