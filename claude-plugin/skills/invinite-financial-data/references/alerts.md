# Alerts, webhooks and end users

Read this before you read or change the user's alerts. To set one up end to end, load the `alert-setup` skill.

## What they are

- An **alert** (`alt_…`) is a rule: a `type` (a filing, news, an earnings call, a dividend, a trading halt, a keyword,
  a fundamental metric, earnings results, an event countdown, a US macro release, a price level or move, a volume
  spike, a price reminder, a chartlang script or indicator), a `condition` and a `trigger`. When it matches it fires
  an event.
- Every event lands in the account's pull feed (`call_api operation_id=listAlertEvents`), with or without a webhook.
- A **webhook** (`whk_…`) is a webhook endpoint that receives each event as a signed POST (Standard Webhooks).
  Its address, signing secret and custom body are never shown to you.
- An **end user** is one of the user's own customers, the `external_user_id` on their alerts, with optional limits.
- Managing alerts, webhooks, end users and scripts costs no credits; fires and deliveries are included in the plan. The
  plan bounds the number of alerts (`meta.quota` of `listAlerts`) and some types (news and news
  keywords, halts, macro, some earnings-call events, short chart intervals); a refusal names the plan.

## Reading

All of these are free `call_api` reads:

- `operation_id=listAlerts` (`status`, `type`, `symbol`, `webhook_id`, `external_user_id` filters),
  `operation_id=getAlert path_params={id: "alt_…"}`.
- `operation_id=listAlertEvents`: the account's feed, oldest first; `query={after: "evt_…"}` continues after the last
  event you hold. `operation_id=listAlertEventsForAlert path_params={id: "alt_…"}` lists one alert's events (paged by
  cursor, no `after`); `type` narrows to one kind (`alert.fired`, `alert.status_changed`, `webhook.disabled`, …). An event
  whose payload has `delivery_skipped` (`fire_cap` for the account's daily cap, `alert_user_fire_cap` for an end user's)
  was kept in the feed but not delivered.
- `operation_id=listWebhooks`, then `operation_id=listWebhookDeliveries path_params={id: "whk_…"}`: the delivery log
  (status, attempts, last HTTP status).
- `operation_id=listAlertUsers` / `getAlertUser` shows each end user's limits and usage; `getAlertUserDefaults` the
  account defaults.

## Changing

- Every change is `prepare_change` (a preview; nothing happens), the user's approval, then `apply_change` (runs it once).
  The approval comes from the host asking the user, or from `approval_url`, which they open themselves. Nothing you send is
  an approval.
- Thirteen operations: create, update, pause, resume, delete and test an alert; update, pause, resume and delete an end
  user and set the defaults; test a webhook and update its description, rate, digest and status.
- A delete cannot be undone; its preview holds the whole current object.
- **Only the user** creates or deletes a webhook, rotates its secret or changes its address, headers or body: in the Data
  API Dashboard. Never do it for them through a shell or another client and never ask for a secret.
- After `outcome_unknown` read the state with the call in `error.next`; never repeat the change blindly.
- Bulk writes (many alerts or end users at once) and uploading a chartlang script are REST operations, not tools:
  tell the user to use the API or the dashboard for them.

## Typed conditions and edits (13.0)

Each alert type has its own condition and trigger schema. For example, PriceMoveAlertConditionInput requires
symbol, direction, pct and baseline; FilingAlertConditionInput takes SEC form filters and company lists.
CreatePriceMoveAlertRequest and CreateFilingAlertRequest contain complete request examples in the published spec.
The generated Alert response is a union selected by type, so narrowing that field also narrows condition and trigger.

When an update sends condition, also send the stored type. A different type is refused: create a new alert instead.
Settings-only updates may omit type. A trigger-only update is checked against the stored type; rearm and
rearm_distance_pct apply to price, price_move and volume_spike, and cooldown_bars only to script and indicator.
`price` and `price_move` alerts in `every_time` mode default to a 60 s `cooldown_seconds` and a `cross_back` re-arm at
0.1 % when those fields are left out; `cooldown_seconds` 0 or `rearm` `auto` opts out.
