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
| H-08 | Session revocation has never been checked against a live Supabase project. | [ACCOUNT_SESSION_RELEASE_CHECKLIST](./engineering/ACCOUNT_SESSION_RELEASE_CHECKLIST.md); T-28 | Operator |
| H-09 | No message reminds anyone before an appointment. Decided 2026-12-24: none for now. Review after one month of measured LINE quota in production. | `AppointmentLineNotificationEventKind` in `prisma/schema.prisma` | Product Owner |

### Before opening

| ID | What | Evidence | Owner |
| --- | --- | --- | --- |
| H-20 | Update vulnerable dependencies that need no major version: axios, es-toolkit, semver, sharp 0.35.6. Add a scheduled `npm audit` to CI. | `npm audit` on 2026-12-26: 11 high, 1 moderate. No workflow audits dependencies today. | Engineering |
| H-24 | Normalize two files to LF, remove one stray CR in each, and add an `eol=lf` rule for source files. | `app/app/personal/wellness/personal-meal-workspace.tsx`, `src/modules/patient-program-rounds/presentation/round-return-path.ts`; `.gitattributes` covers only CSV templates. | Engineering |

### After opening

| ID | What | Evidence | Owner |
| --- | --- | --- | --- |
| H-25 | Count successful LINE password-recovery requests per IP. | `requestLinePasswordRecovery` records only failures; the per-account cap is 3 per hour. | Engineering |
| H-26 | Remove code with no caller. | `src/modules/family/transport/family-management-page-context.ts`; the Server Actions `getActorContextAction` and `setHospitalMembershipReportExportGrantAction`; unreferenced exports, many named `*Internals`. | Engineering |
| H-27 | Regenerate the tutorial videos after the sidebar and sign-in redesign (#148, #149). | `scripts/tutorials` last changed in #113. | Engineering |
| H-28 | Script CSP with nonces, tested in LIFF. | `next.config.ts` sets only `frame-ancestors`, `base-uri` and `object-src`. | Engineering |
| H-29 | Forward the user's IP to Supabase Auth (`Sb-Forwarded-For`). | All users share the VPS address in Supabase's per-IP limits; [RATE_LIMIT_OPERATIONS](./operations/RATE_LIMIT_OPERATIONS.md) raises the limit as the interim step. | Engineering |
| H-30 | Run the app with a DML-only database role instead of `postgres`. | The app connects as the table owner, so RLS does not apply to it. | Engineering, Operator |
| H-31 | Per-user limits on report export, patient import and evidence upload. | They share a pool of 5 connections. Decide from the H-32 results. | Engineering |
| H-32 | Measure care tracking, the Parent overview, Hospital registration import, the largest export and a 500-patient assignment through the real Supabase pooler. | [QUERY_HARDENING_AUDIT](./engineering/QUERY_HARDENING_AUDIT.md), [CARE_TRACKING_PERF](./engineering/CARE_TRACKING_PERF.md) | Engineering, Operator |
| H-33 | Bound the five deferred reads. | `FOLLOW-UP` entries in `scripts/unbounded-find-many-allowlist.json` | Engineering |
| H-34 | Major upgrades, one at a time: Prisma, TypeScript 6 then 7, Next, vitest, ESLint, jsdom. | The remaining `npm audit` entries come from the Prisma CLI, jsdom and ExcelJS chains. | Engineering |
| H-35 | Decide on column-level encryption for LINE user IDs, free-text notes, phone, address and birth date. | Supabase already encrypts at rest. | Product Owner |
| H-36 | Small UI fixes: fallback font in `global-error`, Thai headings that break inside a word because of `text-balance`, and an invitation found to be already accepted should lead to the family page. | `app/globals.css`, `public-form-shell.tsx`, `family-invitation-preview.tsx` | Engineering |
| H-37 | Keep or delete `BUSINESS_FLOW_GAP_CANONICAL.md` (295 KB). | Undecided whether it is delivery evidence. | Product Owner |
| H-38 | Delete one-time scripts when the demo database no longer needs them. | `scripts/report-duplicate-hospital-names.ts`, `scripts/one-off-appointment-browser.mjs` | Engineering |

## Waiting on others

| Item | From |
| --- | --- |
| Official wording and assessor guidance for PAM and PROMs (CARE-01/02, C-03) | Customer |
| Final Terms, Privacy and consent texts, data controller and legal bases (G-01) | Partner agency / DPO |

## Watch list

- **Care-tracking list at 1024–1279 px:** the status column is about 80 px wide, so badges can stack up to four lines (`app/app/services/care-tracking-workspace-view.tsx`). Fix only if staff report it.
- **TypeScript stays on 5.x:** the installed `typescript-eslint` accepts versions below 6.1, and the AST guard tests import the compiler API. Try 7.x only when both support it.
- **Intermittent test failures:** integration `P2028` in the 500-patient assignment test and "Worker forks emitted error" in `assets.test.ts`. Capture the exit code and log if either returns.
