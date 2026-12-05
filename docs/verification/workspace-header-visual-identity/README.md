# Phase VI.7 workspace header visual verification

Baseline: `main` at `396317445b44d3599b128d05854ffaa4ca1fc5ec` (Phase VI.6, PR #83). The header family, workspace rules and module keys are documented in [visual identity: Phase VI.7](../../design/visual-identity.md#phase-vi7-workspace-headers). Every integrated route is listed in the [module header inventory](module-header-inventory.md).

## How the evidence was captured

`npm run test:mobile:layout -- --header` adds a header profile ([`scripts/header-visual-audit-profile.mjs`](../../../scripts/header-visual-audit-profile.mjs)) to the existing mobile layout audit. It uses the same real Next routes, protected layout, `/login` server action, disposable PostgreSQL fixture and locally stubbed Supabase Auth. The Home profile and the standard CI audit are unchanged. The fixture adds one header-only account, `PATIENT_LONG_NAME`, a Patient with a long Thai name and no appointment.

- **Matrix:** 34 routes across 11 role accounts at 320, 390, 768 and 1440 px, which is 136 cases per run. The sidebar is also collapsed at 1440 px. This is a reduced width set agreed with the owner during the phase. The Home profile keeps its own seven widths.
- **Before:** `--baseline 39631744` rebuilds the disposable copy with every baseline `app/` and `src/` file, and leaves out files the baseline lacks. The fixture and harness stay current.
- **Output:** `--output` and `--compare` resolve strictly inside `.artifacts/` and reuse the VI.6 path, manifest and link checks (`scripts/artifact-output-path.mjs`). Cleanup now runs through `runCleanupSteps`/`settleRun`. Each step is attempted, the Next dev tree is ended with `taskkill /t` on Windows, and the original failure is kept.
- **Modal:** the Patient import page opens a required rules dialog on arrival. The harness ticks it and closes it (client state only, recorded as `closedDialog`), so the header is visible and the sidebar toggle reachable.

Each case asserts, before and after alike:

- no horizontal overflow and no containment escape;
- exactly one visible `h1`, not clipped by an overflow container;
- header artwork decorative, loaded at 128 px intrinsic size, square, unfocusable, inside its header and clear of the heading;
- below `lg`: `AppHeader` on root screens only, at most 56 px and with no controls, and no image in `MobileTopBar`;
- from `lg`: no `AppHeader`.

[`scripts/compare-header-visual-audits.mjs`](../../../scripts/compare-header-visual-audits.mjs) requires both summaries to equal the profile exactly. Duplicate, missing, unexpected and non-ok cases fail, and so does a missing collapsed measurement. For each case it checks the screen contract: screen kind, heading text, `AppHeader` presence, height and text, and `MobileTopBar` presence, control and height. It also checks that the baseline has no header artwork and that governance, detail and flow headers stay plain.

## Results

| Run | Result |
| --- | --- |
| Before (`39631744`) | 136 / 136 ok, no overflow or escape |
| After (this branch) | 136 / 136 ok, no overflow or escape |
| Comparator | 136 cases, screen contract identical. 112 content headers and 21 root `AppHeader`s show artwork. Header growth 0 to 58.5 px |

| Fact (after run) | Value |
| --- | --- |
| Screen kinds | 84 root, 44 stack, 8 flow, identical to before |
| `AppHeader` height | 56 px in all 63 mobile/tablet root cases. 21 Personal cases show the 32 px mark |
| `MobileTopBar` images | 0 in 39 stack/flow top bars |
| Platform governance (`ADMIN`, `PATIENT_ADMIN` on `/app`) | No artwork. Hero identical to before |
| Lowest first Home shortcut (below 1440) | 716 px of an 844 px viewport (Patient at 320 px), unchanged from before |

### Header height

Full table: [header-dimensions.md](header-dimensions.md). Raw measurements: [before](before-summary.json), [after](after-summary.json).

| Header | Phones and tablet | 1440 px |
| --- | --- | --- |
| `PageHeader` with artwork | +10.5 to +11 px. The 40 px drawing is taller than one 29.5 px title line | +11.5 px (48 px drawing) |
| `HomeHero` with artwork | +18.5 to +19.5 px | +24 px. The 56 px drawing sets the title row height |
| Plain headers (governance, detail, flow) | 0 | 0 |

Intentional deviations, accepted with this rationale:

- **Narrow titles wrap one line earlier.** The drawing takes 52 px of the title row. "ข่าวสารและสื่อความรู้" wraps at 320 px (+29 px). A two-word Patient name wraps at 390 px (+29.5 px). The synthetic long Thai name grows from four to five lines at 320 px (+58.5 px). In every case the Home shortcut grid stays in the first viewport, and Thai marks are not clipped.
- **Desktop Home hero +24 px.** 56 px is the lower bound of the requested desktop size. Dropping it to 48 px would save 6 px. Owner visual review can choose that without other changes.
- **Long greetings.** Artwork is centred on the title, so with a multi-line greeting it sits beside the middle line.

## Before and after

Left is baseline `39631744`, right is this branch: first viewport, same fixture. The appointment minutes differ because fixture times are relative to each run.

| Surface | Comparisons |
| --- | --- |
| Personal Home | [390](compare/personal-home-390.png), [long Thai name at 320](compare/personal-home-long-name-320.png), [1440](compare/personal-home-1440.png), [1440 collapsed](compare/personal-home-1440-collapsed.png) |
| Work Home | [OSM 390](compare/osm-work-home-390.png), [Member 390](compare/member-work-home-390.png), [Owner 1440](compare/owner-work-home-1440.png), [Parent network Owner 390](compare/network-owner-work-home-390.png), [Patient + Member, long Hospital name](compare/patient-member-long-hospital-390.png), [restricted (neutral)](compare/restricted-work-home-390.png) |
| Platform governance (unchanged) | [ADMIN 390](compare/platform-governance-390.png), [ADMIN 1440](compare/platform-governance-1440.png), [Patient + ADMIN Work](compare/patient-admin-governance-390.png) |
| Patient modules | [Appointments, root with action](compare/patient-appointments-390.png), [Medications, stack at 768](compare/patient-medications-stack-768.png) |
| OSM and Hospital modules | [Assigned patients](compare/osm-assigned-390.png), [Patient directory](compare/hospital-patients-390.png), [Reporting with breadcrumbs and actions, 1440](compare/hospital-reporting-actions-1440.png), [long title at 320](compare/hospital-content-long-title-320.png), [Users with description, 1440 collapsed](compare/hospital-users-1440-collapsed.png) |
| Plain screens | [Patient detail (stack)](compare/patient-detail-stack-390.png), [Password (flow)](compare/password-flow-390.png), [New appointment (flow), 1440](compare/appointment-new-flow-1440.png) |

All 136 pairs, with collapsed-sidebar captures, were written to `.artifacts/vi7-header-after/compare/` (ignored by git). The curated set above was inspected. Personal and Work Home, module headers with descriptions, context chips, breadcrumbs and actions, and the plain screens matched the acceptance criteria.

## Behaviour and contracts

| Contract | Evidence |
| --- | --- |
| ADR-0036 root/stack/flow, Up and Close, bottom tabs | Comparator screen contract, 136 cases. `mobile-screen-model`, `mobile-screen-kind-classification`, `mobile-top-bar-coverage` and `up-navigation` tests unchanged and passing. New `app-header.test.tsx` covers root-only rendering, the bar classes, no controls and plain top bars |
| Header family (HEADER-A) | `app/app-header-family.test.ts` unchanged and passing. Layout contract blocks in `page-header.test.tsx` and `home-hero.test.tsx` |
| PageHeader breadcrumbs, context, actions, `onBreadcrumbClick` | `page-header.test.tsx` (existing and new). Existing page tests for guarded breadcrumbs pass |
| Workspace selection | `workspace-header-artwork.test.ts` runs the Work Home projection chain for Member, Owner, OSM, Patient + OSM, a conflicting record, restricted, ADMIN and Patient + ADMIN. `app/app/page.test.ts` checks the rendered hero |
| Explicit module opt-in | `app/app/module-header-artwork.test.ts` holds the exact header and skeleton inventory |
| Home shortcuts, ranking, eight-tile limit, Hospital scope | Home source and projections are unchanged in this phase. `page.test.ts` and `patient-personal-home.test.tsx` pass with their existing assertions |
| Web and Workspace LIFF | The same components serve both. No LIFF, Proxy, entry, redirect or history file changed (diff below) |

```text
git diff --stat 39631744 -- app/workspace-liff-* app/workspace-liff-document src/components/line src/modules/line app/line \
  proxy.ts next.config.ts src/lib/auth src/modules/auth src/components/home/home-shortcut-grid.tsx \
  src/components/home/work-home-projection.ts src/components/app-shell/mobile-screen-kind.ts \
  src/components/app-shell/up-navigation.ts src/components/ui/mobile-top-bar.tsx prisma public
(empty)
```

## Asset integrity

[asset-digests.json](asset-digests.json) compares committed bytes at the baseline and on this branch.

| Group | Baseline | Current | Unchanged |
| --- | --- | --- | --- |
| Canonical SVGs | 23 | 23 | All byte-identical. The 22 recorded by VI.6 also match that record |
| LINE Rich Menu PNGs | 18 | 18 | All byte-identical. `npm run line:rich-menu:assets -- --check` verified all 18 against generated output |
| LINE deterministic fixtures | 2 | 2 | Byte-identical |

No artwork was added. The registry stays at 23 drawings, and the LINE type's eleven-key table is untouched. No LINE provider command was run.

## Engineering commands executed

```text
npm run test:db:up / npm run prisma:migrate:test          disposable PostgreSQL in WSL Docker
node scripts/mobile-layout-audit.mjs --header --baseline 39631744 --output .artifacts/vi7-header-before   136/136
node scripts/mobile-layout-audit.mjs --header --output .artifacts/vi7-header-after --compare .artifacts/vi7-header-before   136/136
node scripts/compare-header-visual-audits.mjs <before> <after>   136 cases, contract identical
npm run test                                              725/726 files before the guard fix (see below); all pass after
npm run test -- app/app src/components app/class-string-assertion-guard.test.ts   261 files, 2,561 tests passed
npm run test -- scripts                                   166 tests passed
npm run lint                                              passed (no new unbounded findMany)
npm run typecheck                                         passed
npm run line:rich-menu:assets -- --check                  18 PNGs verified
git diff --check                                          clean
```

The first complete run found one failure caused by this phase: `app/class-string-assertion-guard.test.ts` flagged two new class assertions outside a layout-contract block. They were moved into `layout contract —` blocks in the first commit, and the guard and suites pass.

**Not executed, by owner decision to reduce the evidence scope:**

- the 360, 430, 1024 and 1920 px header widths;
- the header run through mocked Workspace LIFF;
- the 91-case Home profile (`--home`, `--home --liff`);
- `npm run test:workspace-liff:browser`;
- the historical Next smoke, whose legacy OSM screening login-return case already fails at the baseline (VI.6 record).

No transport, Home grid or LIFF file changed, so these remain regression checks to repeat if wanted. The production build, the PostgreSQL integration suite and the standard mobile layout audit are delegated to hosted CI, which has not run because the branch is not pushed. Error boundaries and navigation guards are covered by the existing unit suites, not by browser captures. Chromium captures are not real-device LINE verification.

## Remaining work

Owner visual acceptance, including the 48 vs 56 px desktop Home hero choice. Real-device LINE UAT. Deferred Legacy OSM login-return remediation. Phase VI.4 provider rollout. Phase VI.8 sidebar and mobile navigation identity. Phase VI.9 consolidation, including hosted CI for the targeted profiles.
