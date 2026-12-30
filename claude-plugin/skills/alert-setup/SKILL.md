---
name: alert-setup
description: Use when the user wants to be notified about a company, insider trades, holder changes, IPO stages, ownership filings, proposed insider sales, a price, a macro release or a chart signal — create, test, change, pause or delete an Invinite alert, send it to an existing webhook, read what fired, or set per-customer alert limits.
---

# Alert setup

Read alerts, end users and webhooks with `call_api`. Change them in two steps: `prepare_change` shows what would happen
and changes nothing, `apply_change` runs it once after the user approved it. Managing alerts costs no credits; fires and
deliveries cost nothing.

On a read-only connection the two change steps do not exist: say so and point the user to the Data API Dashboard.

## 1. Decide what to watch

Pick the alert `type` from the request:

| The user says | `type` | `condition`, for example |
|---|---|---|
| a new filing (8-K, 10-K, Form 4 …) | `filing` | `{symbols: ["AAPL"], form_types: ["8-K"]}` |
| an insider buys or sells matching shares | `insider_trade` | `{symbols: ["AAPL"], sides: ["buy"], roles: ["officer"], min_value_usd: 10000, include_derivatives: false}` |
| a member of Congress files a trade (STOCK Act) | `politician_trade` | `{symbols: ["NVDA"], politicians: ["P000197"], sides: ["purchase"], amount_gte: 15001}` |
| a manager changes its holdings of a company or ETF | `holder_change` | `{symbols: ["AAPL"], kinds: ["new", "increased"], min_change_pct: 10}` (issuer subjects required) |
| IPO registrations, pricing or withdrawals | `ipo_stage` | `{stages: ["registered", "priced", "withdrawn"]}` (omit subjects for the whole market) |
| a Schedule 13D / 13G ownership filing | `beneficial_ownership` | `{symbols: ["AAPL"], schedule: "13G", min_percent_of_class: 5, include_amendments: true}` |
| a proposed insider sale in Form 144 | `insider_sale_notice` | `{symbols: ["AAPL"], min_market_value_usd: 100000, relationships: ["Officer"]}` |
| a word in filings / news / call transcripts | `filing_keyword`, `news_keyword`, `earnings_call_keyword` | `{keywords: ["recall"], symbols: ["F"]}` |
| any news of a company | `news` | `{symbols: ["NVDA"]}` |
| an earnings call event, results, a dividend, a trading halt | `earnings_call`, `earnings_results`, `dividend`, `halt` | `{symbols: ["TSLA"], statuses: ["halted"]}` (halt) |
| a fundamental metric crossing a value | `fundamental_metric` | see `search_endpoints query="createAlert" variant="fundamental_metric"` |
| days before an event | `event_countdown` | see `search_endpoints query="createAlert" variant="event_countdown"` |
| a price level crossed | `price` | `{symbol: "AAPL", operator: "crosses_above", level: 250}` |
| a % move | `price_move` | `{symbol: "NVDA", direction: "down", pct: 5, baseline: "prior_close"}` |
| unusual volume | `volume_spike` | `{symbol: "TSLA", mode: "relative", interval: "1h", multiple: 3, lookback_bars: 20}` |
| a scheduled price note | `price_reminder` | `{symbol: "bitcoin", asset_class: "crypto", frequency: "daily", time_of_day_minutes: 540, timezone: "America/New_York"}` |
| a CPI / payrolls / yield release or threshold | `macro` | see "Macro rules" below |
| a chart signal (RSI, MACD, moving averages) or the user's own chartlang script | `indicator`, `script` | see "Chart alerts" below |

- Resolve a company to its ticker first (`search_instruments`); crypto goes by its slug with `asset_class: "crypto"`.
- `search_endpoints query="createAlert" variant="<type>"` prints that type's fields and one example (`lookup_catalog
  catalog=alert-types` lists the types); use it for any type not shown above.
- Check the room left: `call_api operation_id=listAlerts` shows the quota in `meta.quota`. Free has no alerts; `news` and
  `news_keyword` need Standard, `halt` and `macro` Lite, some earnings-call events Pro. A refusal names the plan: tell the user.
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

- Insider trades, beneficial ownership and proposed-sale notices need STANDARD; holder changes need PRO; IPO
  stages need LITE. Existing prepaid accounts follow LITE's gates. All types cap combined `ciks` and
  `symbols` at 100; holder changes require at least one issuer subject. Never put manager CIKs in that subject list:
  use `managers` instead. An ETF series is matched by its own ticker, not its trust's CIK.
- Insider side follows acquired A = buy and disposed D = sell. All row filters must match the same transaction.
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

- **No endpoint**: skip the webhook. Every event is in the pull feed (`call_api operation_id=listAlertEvents`).
- **An existing webhook**: `call_api operation_id=listWebhooks` gives the ids (`whk_…`); its address is not shown to you.
  Put the id in the alert's `webhook_ids`.
- **A new webhook, or a new address, headers or body format of one**: only the user does that, in the Data API
  Dashboard, because it decides where their data goes and it shows a signing secret. Tell them, wait, then list the
  webhooks again. Never ask for the secret and never do it for them through a shell or another client.
- Prove a webhook: `prepare_change operation_id=testWebhook path_params={id: "whk_…"}`, let the user approve, apply, then
  `call_api operation_id=listWebhookDeliveries path_params={id: "whk_…"}` for the status.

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
2. Call `apply_change preview_id=<preview_id>`. A host that can ask the user does so now; otherwise the answer is
   `approval_required` with the link. Wait for the user to say they approved, then call it once more. Never loop.
3. You cannot approve for the user, and nothing you send counts as their yes.
4. `approval_declined`: accept it. `preview_expired`: prepare again. `outcome_unknown`: the change was sent once; run the
   read in `error.next`, tell the user what it shows, and never prepare the same change again before that.

A test event of the new alert is its own change: `prepare_change operation_id=testAlert path_params={id: "alt_…"}`.

## 5. Report

Give the alert id and status, how the user reads the events (`call_api operation_id=listAlertEvents query={after:
"evt_…"}` or the webhook), and that you can pause, resume or delete it with the same two steps.

## Changing or removing

- One operation per change: `updateAlert`, `pauseAlert`, `resumeAlert`, `deleteAlert`, `testAlert`; `updateAlertUser`,
  `pauseAlertUser`, `resumeAlertUser`, `deleteAlertUser`, `updateAlertUserDefaults`; `updateWebhook` (only `description`,
  `max_events_per_minute`, `digest_seconds`, `status`) and `testWebhook`. `search_endpoints query=<operation>` shows the
  fields.
- An alert update is bound to the version in the preview: when the alert changed since, it is refused with `conflict` and
  you read it again. The other operations say `no_version_check`.
- **Deleting an alert or an end user cannot be undone.** The preview holds the whole current object: show the user what
  they lose.
- Creating or deleting a webhook and rotating its secret are the user's own actions, as above.

## Macro rules

Find the series and its fields with `call_api operation_id=listMacroSeries`. A ten-year Treasury yield above 4 %:
`type: "macro"`, `condition: {macro_events: ["macro.released", "macro.revised"], macro_families: ["yield_curve"],
macro_threshold: {series_id: "treasury_par_y10", field: "value", operator: "gt", value: 4}}`. A CPI release only:
`macro_events: ["macro.released"], macro_series_ids: ["cpi_all_sa"]`; a payroll revision: `macro.revised` with
`payrolls_sa`. The event's id survives webhook retries; the source release has its own `source_event_id` inside
`reason.details`.

## Chart alerts

- Both types run at each bar close of `interval` on ONE instrument (`symbol`, `asset_class`; `commodity` for
  `XAUUSD` / `XAGUSD`). The shortest interval depends on the plan: Lite 1h, Standard 5m, Pro 1m; `1w` and `1mo` work
  too.
- `indicator`: a built-in template (`call_api operation_id=listAlertTemplates` lists them: RSI, MACD signal, price vs a
  moving average, moving-average cross, new N-week high / low, Bollinger squeeze, ATR move; each with its
  `equivalent_condition`) as `condition.template: {key: "rsi-cross", inputs: {level: 30, direction: "below"}}`, or a
  structured condition (`lhs`, `comparator`, `rhs`, optional `filters`; `lookup_catalog catalog=indicators` lists
  every indicator with its series keys; `id=<id>` adds its parameters).
- `script`: the user's own chartlang script, by `condition.script_version_id` (`scv_…`). Uploading and compiling a
  script is a REST call (`POST /v1/scripts`), not a tool: send the user there or to the dashboard. Read their scripts
  and versions with `call_api operation_id=listScripts` and `operation_id=listScriptVersions path_params={id: "<id>"}`; a version with compile errors
  cannot be used. An alert keeps the version it was created with. While hosted scripts are switched off, these
  routes answer 503 `unavailable`: say so rather than retrying.
- Chains: a script's external series inputs are bound in `condition.series_inputs`, keyed by the input's key:
  `{kind: "ohlc", field: "hl2"}`, `{kind: "builtin_indicator", indicator_id: "rsi", series_key: "rsi", params:
  {length: 14}}` or `{kind: "script_output", node_key: "n1", slot_id: "<plot slot id>"}` with the producer in
  `condition.nodes` (`[{node_key: "n1", script_version_id: "scv_…"}]`, at most 4). The slot ids are the producer
  version's `manifest.plots[].slotId` (`call_api operation_id=listScriptVersions path_params={id: "<id>"}`); a version's `alert_ids` are what
  `condition.alert_ids` may name.
- Pre-close: `condition.evaluation: {kind: "pre_close", offset_minutes: 15}` evaluates the forming bar 15 minutes
  before the US close and delivers only then (crypto and commodities also need `exchange`, e.g. `"NYSE"`).

## End users (the user's own customers)

When the user builds alerts for its customers, each customer is an `external_user_id` on the alert and an end user of
the account.

- Limits per end user: `max_active_alerts` (active + paused + scheduled), `max_script_alerts` (script and indicator
  alerts among them), `max_fires_per_day` (UTC day). The effective limit is the user's own value, else the account
  default (`updateAlertUserDefaults`), else none; the plan quota stays the ceiling.
- `prepare_change operation_id=updateAlertUser path_params={external_user_id: "…"} body={max_active_alerts: 50}` sets one;
  `null` clears a value.
- A create beyond a limit is refused (`alert_user_limit_reached`); for a paused user (`alert_user_paused`). A lowered
  limit keeps existing alerts and refuses new ones. `prepare_change` of the create with the `external_user_id` shows it
  before you promise a customer an alert.
- Beyond `max_fires_per_day` the fire stays in the feed but is not delivered that day (one
  `alert_user.fire_cap_reached` event); deliveries resume at 00:00 UTC.
- `pauseAlertUser` stops every alert of the end user and refuses creates until `resumeAlertUser`, which re-arms exactly what was paused.
- `deleteAlertUser` erases the end user (its alerts, events and deliveries, permanently; `deleting` while it runs) and needs
  the user's approval like every change. A feed cursor naming an erased event is refused: restart from the last event you hold.
- Many end users at once is a REST batch call, not a tool.


## Typed conditions and edits (13.0)

Each alert type has its own condition and trigger schema. For example, PriceMoveAlertConditionInput requires
symbol, direction, pct and baseline; FilingAlertConditionInput takes SEC form filters and company lists.
CreatePriceMoveAlertRequest and CreateFilingAlertRequest contain complete request examples in the published spec.
The generated Alert response is a union selected by type, so narrowing that field also narrows condition and trigger.

When an update sends condition, also send the stored type. A different type is refused: create a new alert instead.
Settings-only updates may omit type. A trigger-only update is checked against the stored type; rearm and
rearm_distance_pct apply to price, price_move and volume_spike, and cooldown_bars only to script and indicator.

### Verify explicit selections

Before creating a rule, use `resolve_alert_subjects` with `inputs` (ticker or CIK identities) and the intended alert
`context.type`. This read uses `resolveAlertSubjects`, costs one credit per batch of up to 100 selections, and creates
no rules. People never appear as eligible subjects. Keep unknown, ambiguous and unverified identities unresolved;
never replace a CIK by an arbitrary fund series. Create and condition edits reject incompatible selections with
`invalid_parameter`, absent processing coverage with `not_covered`, and a failed verification read with `unavailable`.

Without a connected Invinite Data MCP server, load the `invinite-data-cli` skill: it maps every tool named here to an `invd` command.
