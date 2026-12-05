# Phase VI.8 compact navigation verification

Baseline: `main` at `d3d48f78a3b2910a8f0152af4fc1064e3a2aba81` (Phase VI.7, PR #84). The rules are in [visual identity: Phase VI.8](../../design/visual-identity.md#phase-vi8-compact-navigation). See also the [compact artwork inventory](compact-artwork-inventory.md) (with the contact sheet) and the [semantic mapping](semantic-mapping-inventory.md).

## How the evidence was captured

`npm run test:mobile:layout -- --navigation` adds a navigation profile ([`scripts/navigation-visual-audit-profile.mjs`](../../../scripts/navigation-visual-audit-profile.mjs)) to the existing mobile layout audit. It uses real Next routes, the protected layout, the `/login` server action, the disposable PostgreSQL fixture and locally stubbed Supabase Auth.

- **Matrix, declared before the run:** 26 role routes across 10 fixture accounts at 320, 390, 768 and 1440 px, which is 104 cases. The accounts are Patient, OSM, Hospital Member, Hospital Owner, Parent network Owner, Platform Admin, Patient + Platform Admin, Patient + Hospital Member, Patient + OSM and a restricted workspace. At 1440 px the sidebar is also collapsed, giving 26 more rail measurements. The routes are each workspace's Home, the active modules, a utility page, a stack detail screen and two flow screens.
- **Declared artwork:** every case states by hand which sidebar items, tab and brand row show artwork. The comparator checks the after run against this declaration, not against observations.
- **Before:** `--baseline d3d48f78` renders that commit's `app/` and `src/` in the disposable copy. The fixture and harness stay current.
- **Per case:** link destinations, names, current state, row, icon-slot, label and pending-dot geometry, every navigation image, and `MobileTopBar` images. Each case also checks keyboard focus on the current link.
- **At 1440 px:** `prefers-reduced-motion: reduce`, the collapsed rail, and the rail tooltip on hover.
- **Pending navigation:** on the two declared cases the harness holds the destination request, clicks the link, captures and measures the loading state, then releases it.
- **Output:** `--output`, `--compare` and the manifest reuse the VI.6 path, link, overlap and manifest checks ([`artifact-output-path.mjs`](../../../scripts/artifact-output-path.mjs)). Cleanup runs through `runCleanupSteps`/`settleRun` ([`evidence-cleanup.mjs`](../../../scripts/evidence-cleanup.mjs)). When a memory-pressure stop interrupted one after run, the next run refused to reuse its directory because it had content but no manifest. The run was repeated into a fresh directory, and nothing was deleted.

Each case asserts, before and after alike:

- **Images:** every navigation image is decorative, loaded, square and unfocusable. Compact artwork appears only on a current link; the brand mark is the only other image.
- **Desktop:**
  - The sidebar is 272 px, or 72 px collapsed. The brand row is 72 px, and every row is at least 40 px.
  - Every icon slot is 20 × 20.
  - In the expanded list, every label starts at the same offset.
  - In the rail, the icon (or the icon with its pending dot) is centred and inside the link.
  - Pending dots are not covered, and no bottom navigation shows.
- **Below `lg`:**
  - Bottom tabs show on root and stack screens only, never on flow screens, and the bar is 64 px.
  - Tab slots are 20 × 20 and targets at least 44 px. Dots are not covered, and no sidebar shows.
- **Reduced motion:** no sidebar transition and no pending pulse.

[`scripts/compare-navigation-visual-audits.mjs`](../../../scripts/compare-navigation-visual-audits.mjs) requires both summaries to equal the declared matrix exactly. Missing, duplicate, unexpected and non-ok cases fail, and so does a missing rail measurement. For every case, expanded and collapsed, it requires these to be identical before and after:

- the screen kind, the sidebar box, and the brand row box, text and toggle;
- the section headings;
- every sidebar link's destination, name, label, current state and tooltip;
- every row, icon-slot, label and dot box;
- the workspace switch;
- the bottom bar box, every tab's destination, name, label and current state, and every tab box, slot, label and dot box;
- `MobileTopBar` images and the pending captures.

The baseline must have no navigation image. The after run must show exactly the declared sidebar, tab and brand artwork, and Platform governance cases must show none.

## Results

| Run | Result |
| --- | --- |
| Before (`d3d48f78`) | 104 / 104 ok, no overflow, escape or error |
| After (this branch) | 104 / 104 ok, no overflow, escape or error |
| Comparator (`change`) | 104 cases: contract and geometry identical, declared artwork exact. 15 desktop cases show sidebar artwork, 36 phone and tablet cases show tab artwork, 8 show the brand mark |
| Workspace LIFF (mocked, 390 px) | Not completed. See [Workspace LIFF](#workspace-liff) |

| Measurement (after run, identical to before) | Value |
| --- | --- |
| Expanded sidebar / collapsed rail | 272 px / 72 px in every desktop case |
| Desktop brand row | 72 px in every case, with or without the mark |
| Sidebar navigation rows | 40 px for every link, expanded and collapsed |
| Label offset in a row | 44 px for every link, current or not |
| Icon slot | 20 × 20 for every glyph and every 24 px drawing |
| Bottom navigation | 64 px wherever it shows. Hidden on all 6 flow phone and tablet captures |
| Screen kinds | 76 root, 20 stack, 8 flow |
| Keyboard focus | 84 cases with a visible current link: reached by Tab, `:focus-visible`, visible ring |
| Rail tooltip | Shown for the current item in all 24 rail cases that have one, never focusable |
| Reduced motion (1440 px) | Sidebar `transition-duration` 0 s. Pending pulse `animation-name: none` |
| Pending dots | 40 measured dots, none covered: OSM appointment acceptance, Platform onboarding and support, and the aggregated More tab |
| Pending navigation | Desktop (Owner opens "รายงานโรงพยาบาล"): spinner after the label, "กำลังเปิดหน้า". Mobile (Patient taps "นัดหมาย"): spinner replaces the icon, `aria-busy`, "กำลังเปิดนัดหมาย". Identical before and after |

Full per-case table: [navigation-dimensions.md](navigation-dimensions.md). Raw measurements: [before](before-summary.json), [after](after-summary.json).

## Before and after

Left is baseline `d3d48f78`, right is this branch: first viewport, same fixture.

| Surface | Comparisons |
| --- | --- |
| Desktop expanded | [Patient, brand mark and Home](compare/patient-sidebar-1440.png), [Owner, "ผู้ใช้และสิทธิ์"](compare/owner-sidebar-users-1440.png), [OSM, assigned patients](compare/osm-sidebar-1440.png), [Patient + Member in Work](compare/patient-member-work-1440.png) |
| Desktop rail | [Patient](compare/patient-rail-1440.png), [Owner](compare/owner-rail-users-1440.png), [OSM with a pending dot](compare/osm-rail-pending-dot-1440.png) |
| Current utility and two current items | [Owner settings (glyph)](compare/owner-utility-settings-1440.png), [Owner "นัดหมายใหม่" flow, where two items are current today](compare/owner-two-current-items-1440.png) |
| Pending navigation | [Desktop](compare/owner-pending-navigation-1440.png), [mobile tab](compare/patient-tab-pending-390.png) |
| Patient tabs | [Home](compare/patient-tabs-home-390.png), [บริการ](compare/patient-tabs-service-390.png), [ข้อมูลสุขภาพ (glyph)](compare/patient-tabs-health-glyph-390.png), [โปรไฟล์ / More (glyph)](compare/patient-tabs-profile-390.png), [flow, no tabs](compare/patient-flow-no-tabs-390.png) |
| Work tabs | [OSM](compare/osm-tabs-390.png), [OSM stack detail](compare/osm-stack-tabs-390.png), [Hospital Member](compare/member-tabs-390.png), [Patient + OSM at 320](compare/patient-osm-work-320.png), [Owner tablet, no current tab](compare/owner-tablet-768.png), [restricted workspace](compare/restricted-work-390.png) |
| Platform governance (unchanged) | [ADMIN desktop](compare/admin-governance-1440.png), [Patient + ADMIN in Work](compare/patient-admin-governance-1440.png), [ADMIN tabs](compare/admin-governance-tabs-390.png) |

All 104 pairs, the 26 rail pairs and both pending pairs were written to `.artifacts/` (ignored by git). The curated set above was inspected. The current item keeps its fill, text and weight, so it reads as current without the drawing or without colour.

## Behaviour and contracts

| Contract | Evidence |
| --- | --- |
| Destinations, order, groups, labels, accessible names, current state | Comparator, 104 cases plus 26 rails, identical before and after. Projection and active-state files are unchanged (diff below) |
| Customer Patient menu (หน้าหลัก, ข้อมูลสุขภาพ, นัดหมาย, บริการ, โปรไฟล์) | `mobile-bottom-navigation-artwork.test.tsx` checks order, wording and links. Browser comparator, Patient cases |
| Work tab projection, More, pending-action hrefs and counts | `mobile-tab-projection`, `navigation-pending-actions` and `mobile-bottom-navigation` tests unchanged and passing. `navigation-artwork-contract.test.ts` runs the real projections for nine actors |
| Artwork mapping, governance and utility exclusions, query rules | `navigation-artwork.test.ts`, `navigation-artwork-contract.test.ts` |
| Hybrid presentation, opt-in, pending dot and spinner | `navigation-list.test.tsx`, `mobile-bottom-navigation-artwork.test.tsx`, `app-sidebar-artwork.test.tsx`, `app-sidebar.test.tsx` |
| More hub unchanged | `more-menu-navigation.test.tsx`: no image on any row for seven actors |
| Sidebar persistence, tooltips, collapsed rail | `desktop-sidebar-state`, `desktop-sidebar-toggle`, `app-sidebar` and `responsive-layout` tests. Browser rail, tooltip and reduced-motion checks |
| ADR-0036 root/stack/flow, guards | `mobile-screen-model`, `mobile-screen-kind*`, `up-navigation` and `mobile-bottom-navigation` guard tests unchanged and passing. Comparator screen kinds |
| Web and Workspace LIFF share one implementation | No LIFF, Proxy or transport file changed. See the mocked run below |

```text
git diff --stat d3d48f78 -- src/components/app-shell/application-navigation.ts src/components/app-shell/customer-navigation.ts \
  src/components/app-shell/mobile-tab-projection.ts src/components/app-shell/navigation-state.ts \
  src/components/app-shell/mobile-navigation-state.ts src/components/app-shell/navigation-pending-actions.ts \
  src/components/app-shell/desktop-sidebar-state.ts src/components/app-shell/workspace-switch.tsx \
  src/components/app-shell/more-menu-navigation.tsx src/components/app-shell/mobile-navigation-guard.tsx \
  src/components/app-shell/mobile-screen-kind.ts src/components/app-shell/up-navigation.ts src/components/ui/mobile-top-bar.tsx \
  src/lib/artwork/registry.ts public/assets/artwork public/line proxy.ts prisma app/workspace-liff-*
(empty)
```

## Workspace LIFF

The profile supports `--navigation --liff`: seven fixed LINE destinations at 390 px, compared with `--same-presentation --liff`. One mocked run was started. It ran at the same time as the full unit suite and made no progress for about 45 minutes on its first case, so it was stopped. Its process tree and disposable copy were removed, and the run was not repeated. No result is claimed for it.

No LIFF, Proxy, entry, redirect, history or transport file changed (diff above). Both transports render the same `AppShell`, `AppSidebar`, `NavigationList` and `MobileBottomNavigation`. Artwork reads only the projected href and current state, never a LIFF marker. A repeat run on an idle machine remains an open regression check.

## Asset integrity

[asset-digests.json](asset-digests.json) compares committed bytes at the baseline and on this branch.

| Group | Baseline | Current | Unchanged |
| --- | --- | --- | --- |
| Canonical SVGs | 23 | 23 | All byte-identical and equal to the VI.7 record |
| LINE Rich Menu PNGs | 18 | 18 | All byte-identical |
| LINE deterministic fixtures | 2 | 2 | Byte-identical |
| Compact SVGs (added) | 0 | 17 | 9,286 bytes in total |

The LINE type's eleven-key table and mappings are untouched. No LINE provider command was run, and no LINE PNG was regenerated.

## Known limitations

- **Pending dot beside current artwork.** In this fixture no current item carries a pending dot in the browser. The unit tests cover that combination for the sidebar ("จัดบริการ") and the bottom tab ("ผู้ป่วยที่ดูแล"). In both, the dot keeps its position and stays on top.
- **Two current items.** On "นัดหมายใหม่" both "รายการนัดหมาย" (prefix) and "นัดหมายใหม่" (exact) are current today, so both show artwork. The active-state rules are unchanged by design.
- **Rail with a pending dot.** In the rail, an item with a dot centres the icon and dot together, as before VI.8.
- **No current tab.** The Owner's "ผู้ใช้และสิทธิ์" and "รายงานโรงพยาบาล" are not among the Owner's four Work tabs, so no tab is current there on phones and tablets.
- **Images load on activation.** A compact drawing loads the first time an item becomes current. Its slot is reserved, so nothing moves while it loads.
- **Device coverage.** Chromium captures are not real-device LINE WebView verification.
