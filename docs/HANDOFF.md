# DEMI Handoff

The only handoff file in this repository. Overwrite it in place: correct, add or remove rows, and never append a dated section. A closed item is deleted; its history is in git and the pull request.

## Current state

- `main` holds every merged flow in [CONTEXT.md](./CONTEXT.md). UAT has passed for almost all of them.
- Production is not live. The demo runs on Vercel. The VPS runbooks exist, and their evidence is not recorded.
- Before opening: every open row of [RELEASE_GATE](./operations/RELEASE_GATE.md) (T-xx operations, G-xx governance, C-xx content). That file owns their status; do not copy it here.

## In progress

Nothing.

## Open items

| ID | What | Evidence | Owner |
| --- | --- | --- | --- |
| H-01 | Desktop Back and the iOS swipe-back gesture lose a one-time credential link while its dialog is open. The link must be issued again. | [DESIGN.md](../DESIGN.md) “Credential hand-off”; `src/components/credential-handoff/` | Engineering |
| H-02 | A keyring and a rehearsed rotation for `IDENTITY_HASH_SECRET` are agreed but not built. Only the split from the signing secret is done. Until then the secret must never change. The rotation must also cover `AccountSession.sessionHash`, which uses the same secret; otherwise a revoked session no longer matches its stored row. | `src/lib/env/server.ts`; `src/modules/auth/services/account-session-identity.ts`; [ADR-0039](./adr/0039-account-session-registry.md); [DEPLOY_VPS](./operations/DEPLOY_VPS.md) §5 | Engineering |
| H-04 | The อสม. of a one-off visit is not told when it is rescheduled or cancelled. Recipients come from the patient's current assignment. Decided 2026-12-24: tell the อสม. who has the visit. | `src/modules/appointments/services/appointment-line-notification-recipient-service.ts` | Engineering |
| H-05 | Staff can create an appointment, or move one, to a time in the past. Decided 2026-12-24: refuse both. | `src/modules/appointments/schemas/appointment-schemas.ts`; `src/modules/appointments/services/appointment-service.ts` | Engineering |
| H-06 | Ending care cancels future appointments only. The ACTIVE Program and overdue appointments stay open. Decided 2026-12-24: close both automatically, with the reason that care ended. Such a Program does not count as completed in reports. | `src/modules/patient-hospital-relationship/services/patient-hospital-relationship-end-service.ts` | Engineering |
| H-08 | Session revocation has never been checked against a live Supabase project. | [ACCOUNT_SESSION_RELEASE_CHECKLIST](./engineering/ACCOUNT_SESSION_RELEASE_CHECKLIST.md); T-28 | Operator |
| H-09 | No message reminds anyone before an appointment. Decided 2026-12-24: none for now. Review after one month of measured LINE quota in production. | `AppointmentLineNotificationEventKind` in `prisma/schema.prisma` | Product Owner |
| H-11 | An อสม. gets no LINE message when a patient is assigned to them. The event kind and its text exist, but nothing creates the event. Decided 2026-12-24: tell the อสม. about newly assigned patients, with one message per อสม. for a bulk assignment. | `createPatientOsmAssignmentLineNotificationIntent` in `src/modules/appointments/services/appointment-line-notification-outbox-service.ts` | Engineering |

## Waiting on others

| Item | From |
| --- | --- |
| Official wording and assessor guidance for PAM and PROMs (CARE-01/02, C-03) | Customer |
| Final Terms, Privacy and consent texts, data controller and legal bases (G-01) | Partner agency / DPO |

## Watch list

- **Care-tracking list at 1024–1279 px:** the status column is about 80 px wide, so badges can stack up to four lines (`app/app/services/care-tracking-workspace-view.tsx`). Fix only if staff report it.
- **TypeScript stays on 5.x:** the installed `typescript-eslint` accepts versions below 6.1, and the AST guard tests import the compiler API. Try 7.x only when both support it.
