# ADR-0038: Grouped medication reminders

- Status: Accepted (Product Owner, 2026-12-20)
- Date: 2026-12-20
- Amends: [ADR-0033](./0033-line-flex-notification-cards.md) (medication reminder card and the row a medication reminder is rendered from).
- Does not change: who is reminded, opt-in, friendship and binding checks, the 15-minute first-attempt lateness, retry counts, delays and window, quota handling, the Flex/text switch, the lock-screen `altText` rule, appointment notifications.

## Context

The medication reminder outbox had one row per (`MedicationSchedule`, local date, local time), and a schedule belongs to exactly one medication. A Patient who takes three medications at 07:00 therefore received three LINE Push messages at 07:00. Each Push to one recipient uses one message of the LINE Official Account's monthly quota, so the cost grew with the number of medications, not with the number of times a Patient needs a reminder.

LINE asks that a retry keep the same content and recipient while it reuses the `X-Line-Retry-Key` ([Retrying an API request](https://developers.line.biz/en/docs/messaging-api/retrying-api-request/)). A grouped message reads several medications, so it needs an explicit rule for what happens when one of them changes between attempts.

## Decision

- **D1 — Grouping key.** One dispatch per (recipient User, local date, local time) at the exact minute, Asia/Bangkok. 07:00 and 07:05 are two dispatches; there is no time bucketing.
- **D2 — One dispatch, one Push, one retry key.** The items are frozen at the first attempt. Every attempt renders the same items in the same order.
- **D3 — Before the freeze** a stale medication (renamed, stopped, schedule changed) is left out of the card. When none remains, the dispatch is `SUPPRESSED` with `STALE_SOURCE` and LINE is not called.
- **D4 — After the freeze** one stale item suppresses the whole dispatch with `STALE_SOURCE`. A smaller card is never rendered, because it would reuse the retry key with different content.
- **D5 — Late items.** A medication whose occurrence is materialized after the dispatch was frozen, or after it ended, is recorded as `EXCLUDED` and gets no Push of its own.
- **D6 — Card.** Title "ยาถึงเวลาแล้ว", the field "เวลา", then the medication names in Thai collation order (`scheduleId` breaks a tie), each at most 120 characters. Up to five medications have one "ยา" field each; with more, the first four are named and the field "ยาอื่น" says "และอีก N รายการ". Note, button and `altText` are unchanged, and the text fallback is unchanged.
- **D7 — No names at rest.** The outbox stores identifiers and versions only. Names are read at send time and are never logged.

### Data model

Migration `20261220100000_medication_reminder_dispatch` drops `MedicationLineReminderNotification` without a backfill (the application is not live) and creates:

- `MedicationLineReminderDispatch`: the delivery row (state, lease, attempts, retry key, outcome), unique on (`recipientUserId`, `localDate`, `localTime`). `itemsFrozenAt` is set exactly when `firstAttemptAt` is (database CHECK).
- `MedicationLineReminderDispatchItem`: one due schedule of a dispatch with `state` `CANDIDATE`, `INCLUDED` or `EXCLUDED`, unique on (`scheduleId`, `localDate`, `localTime`), deleted with its dispatch.

Row level security is enabled on both tables.

### State flow

1. Materialization inserts the dispatches and their `CANDIDATE` items in one transaction, so a worker never claims a dispatch without its items. It holds a share lock on a dispatch while it adds an item, so a concurrent freeze cannot leave a `CANDIDATE` behind.
2. A claim checks the recipient, then each item.
3. Reserving the first attempt sets `itemsFrozenAt` and moves the items to `INCLUDED` or `EXCLUDED` in the same transaction.
4. Immediately before every Push the recipient and the `INCLUDED` items are checked again.
5. A first attempt that never reached LINE (execution budget, monthly quota, first-attempt deadline) is undone: `itemsFrozenAt` is cleared and the items return to `CANDIDATE`. A released dispatch freezes again from current data on its next claim.

## Consequences

- The monthly quota for medication reminders depends on the number of distinct reminder times per Patient per day, not on medications × times ([LINE_PRODUCTION_SETUP.md §8](../operations/LINE_PRODUCTION_SETUP.md)).
- Readiness and drain counts for medication reminders now count dispatches; the drain also reports `itemsIncluded` and `itemsExcluded`.
- Editing one medication between a failed attempt and its retry stops the reminder for every medication of that minute. Before, it stopped only the edited one. This is accepted to keep the payload immutable; the window is the retry delay.
- A medication added or rescheduled to a minute whose dispatch was already attempted is not reminded for that minute.
- A card names at most five medications; the Patient opens DEMI for the full list.
