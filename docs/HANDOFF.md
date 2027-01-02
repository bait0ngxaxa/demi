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
| H-20 | Update our `sharp` from 0.35.3 to 0.35.6 together with the Rich Menu images and `assets-linux.sha256.json`, in one reviewed PR. | `npm audit`: `sharp` (GHSA-rgj7-g3m4-5g8c, GHSA-wq5f-xc86-pv6w). 0.35.6 renders different bytes on Linux CI and Windows, so `assets.test.ts` fails (#154). Only scripts and tests use this copy; Next has its own 0.35.5. | Engineering |
| H-41 | Turn on Dependabot alerts in the repository settings, and dismiss the accepted entries of H-34 with a reason. | No workflow or service watches dependencies today. | Product Owner |

### After opening

| ID | What | Evidence | Owner |
| --- | --- | --- | --- |
| H-25 | Count successful LINE password-recovery requests per IP. | `requestLinePasswordRecovery` records only failures; the per-account cap is 3 per hour. | Engineering |
| H-27 | Regenerate the tutorial videos after the sidebar and sign-in redesign (#148, #149), the return to the page a round was opened from, and the next step that opens after a skip or a health path review (ADR-0036). | The scenarios follow the current screens; the published videos do not. | Engineering |
| H-28 | Script CSP with nonces, tested in LIFF. | `next.config.ts` sets only `frame-ancestors`, `base-uri` and `object-src`. | Engineering |
| H-29 | Forward the user's IP to Supabase Auth (`Sb-Forwarded-For`). | All users share the VPS address in Supabase's per-IP limits; [RATE_LIMIT_OPERATIONS](./operations/RATE_LIMIT_OPERATIONS.md) raises the limit as the interim step. | Engineering |
| H-30 | Run the app with a DML-only database role instead of `postgres`. | The app connects as the table owner, so RLS does not apply to it. | Engineering, Operator |
| H-31 | Per-user limits on report export, patient import and evidence upload. | They share a pool of 5 connections. Decide from the H-32 results. | Engineering |
| H-32 | Measure care tracking, the Parent overview, Hospital registration import, the largest export and a 500-patient assignment through the real Supabase pooler. | [QUERY_HARDENING_AUDIT](./engineering/QUERY_HARDENING_AUDIT.md), [CARE_TRACKING_PERF](./engineering/CARE_TRACKING_PERF.md). The VPS is in Thailand, roughly 28 ms per round trip from the database in Singapore (published measurement, not ours). | Engineering, Operator |
| H-33 | Bound the five deferred reads. | `FOLLOW-UP` entries in `scripts/unbounded-find-many-allowlist.json` | Engineering |
| H-34 | Major upgrades, one at a time: Prisma, TypeScript 6 then 7, Next, vitest, ESLint, jsdom. | `npm audit` on 2026-12-27: 8 high besides `sharp` (H-20). Prisma CLI: `prisma`, `@prisma/config`, `effect` (GHSA-7589-6fvf-x4pw), `deepmerge-ts` (GHSA-ggr8-5vv4-36mx). Tests only: `jsdom`, `parse5` (GHSA-wp8c-jm64-5g84). ExcelJS: `exceljs`, `unzipper` (GHSA-2756-j7rr-9464). Entries without an advisory ID only depend on one that has it. | Engineering |
| H-35 | Decide on column-level encryption for LINE user IDs, free-text notes, phone, address and birth date. | Supabase already encrypts at rest. | Product Owner |
| H-37 | Keep or delete `BUSINESS_FLOW_GAP_CANONICAL.md` (295 KB). | Undecided whether it is delivery evidence. | Product Owner |
| H-48 | Decide whether a form must survive "sign out all other devices". Today that device goes to `/login` on the next save and loses the form; nothing is saved. | Browser check in PR #162, follow-up and goal plan forms: the provider session is gone, the Supabase client deletes the cookies inside the action, and Next.js re-renders the page. Affects any Server Action form. A single revoked device or deleted cookies keep the form. | Engineering |
| H-54 | Use `refreshAfterCommit` and `isUnconfirmedOutcome` in the other Server Actions. | About 30 action files still refresh the cache inside the `try` of the write, for example `run` in `hospital-service-areas/transport/server-actions.ts`. A refresh that fails after the commit is then answered as an error, in some of them with "try again". Found by reading; no case is recorded. | Engineering |

## Waiting on others

| Item | From |
| --- | --- |
| Official wording and assessor guidance for PAM and PROMs (CARE-01/02, C-03) | Customer |
| Final Terms, Privacy and consent texts, data controller and legal bases (G-01) | Partner agency / DPO |

## Watch list

- **H-43, Hospital bulk registration:** it queries row by row inside a 5-second transaction. Keep files at 30 rows or fewer, which the page recommends but does not enforce; a failure saves nothing. Fix only when an operator needs larger files.
- **H-44, patient import:** one request handles the whole file. Keep files at 50 rows or fewer, which the page recommends but does not enforce; after a timeout the same file can be sent again, and saved rows are reported as existing. Fix only when an operator needs larger files.
- **Care-tracking list at 1024–1279 px:** the status column is about 80 px wide, so badges can stack up to four lines (`app/app/services/care-tracking-workspace-view.tsx`). Fix only if staff report it.
- **TypeScript stays on 5.x:** the installed `typescript-eslint` accepts versions below 6.1, and the AST guard tests import the compiler API. Try 7.x only when both support it.
- **Intermittent test failures:** integration `P2028` in the 500-patient assignment test and "Worker forks emitted error" in `assets.test.ts`. Capture the exit code and log if either returns.
