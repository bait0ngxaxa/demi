# Phase VI.5 Home visual verification

## Reference and baseline

The owner's `DEMI-VI5-layout-preview.html` was opened in Chromium and inspected for Patient and Work Home at both preview sizes. The four separately named reference PNGs were unavailable locally. The previews establish Concept D artwork, the mobile four-column grid, horizontal Patient cards, and grouped desktop Work rows. The application keeps the real DEMI text, desktop container queries, and individual role projections. The services tile uses a coordination board because the route covers multiple types of care. The new-appointment calendar uses a plus rather than a confirmation mark. The overflow tile retains the original utility treatment.

The before views use the Home implementation from main at `8e62030c`, which contains the reviewed Phase VI.1–VI.3 foundation from PR #81. Both sides are captures of the running Next.js application using the existing Playwright mobile layout audit, real sign-in and route guards, disposable PostgreSQL and locally stubbed Supabase Auth. The before and after fixtures use generated identifiers and relative appointment times, so the visible appointment time can differ by a few minutes. Fixed mobile navigation renders at the original viewport position in full-page captures. The no-upcoming-appointment Patient screens in the responsive sheet keep the entire shortcut grid visible at 320 px.

## Actual application screenshots

| Surface | Before and after |
| --- | --- |
| Patient mobile | [390 px](patient-mobile-390.png), [320 px](patient-mobile-320.png), [without family and upcoming appointment](patient-without-family-390.png) |
| Patient desktop | [1440 px expanded](patient-desktop-1440.png), [1440 px collapsed](patient-desktop-1440-collapsed.png) |
| Work mobile | [OSM](osm-mobile-390.png), [Member](member-mobile-390.png), [Owner with overflow](owner-mobile-390.png), [Owner at 320 px](owner-mobile-320.png) |
| Work desktop | [Owner expanded](owner-desktop-1440.png), [Owner collapsed](owner-desktop-1440-collapsed.png) |
| Role and access boundaries | [Patient + Member with long hospital name](multi-role-mobile-390.png), [Patient + OSM](multi-role-osm-mobile-390.png), [restricted Member without tools](restricted-mobile-390.png), [platform ADMIN mobile](platform-admin-mobile-390.png), [platform ADMIN desktop](platform-admin-desktop-1440.png), [Patient + ADMIN Work](platform-multi-role-mobile-390.png) |
| Responsive evidence | [320, 360, 390 and 430 px](responsive-mobile.png), [1024, 1440 and 1920 px](responsive-desktop.png) |
| Artwork | [Current registry at 128, 32, 40, 48 and 56 px](artwork-contact.png), [destination inventory](../../design/visual-identity.md#phase-vi5-home-destination-inventory) |

The audit covers each width for Patient, OSM, Member, Owner, Parent network Owner, platform ADMIN, Patient + ADMIN, Patient + Member, Patient + OSM and restricted Member. The multi-role accounts cover both routes, and the 1440 px runs also exercise the actual sidebar toggle. Patient data errors such as news and knowledge failure are asserted through the focused Patient component test. Optional content, no upcoming appointment, limited OSM tools, Member restrictions, Owner overflow and a fully unavailable hospital workspace are covered by browser fixtures.

Visual review found the existing two-line ellipsis on “รายงานโรงพยาบาล” at 320 px in both captures. The full text remains the link's accessible name and is visible at the wider sampled widths. The desktop Patient border and backing surface follow the existing application, which differs from the white preview cards. Long Work descriptions may wrap onto an extra line near the tool-group container threshold. Group structure and full-row clicks are preserved.

## Reproduction

Use the [mobile layout audit setup](../../engineering/MOBILE_LAYOUT_AUDIT.md#running-it), including its disposable database and external Playwright tooling. The targeted profile produces all full-size screens and a link-contract summary under `.artifacts/home-visual-identity/`. Keep separate before and after output directories. For the before run, use baseline Home sources and the same audit script, containment helper and synthetic fixture from VI.5.

```powershell
npm run artwork:contact-sheet
npm run test:mobile:layout -- --home
node scripts/compare-home-visual-audits.mjs .artifacts/home-visual-identity-baseline/summary.json .artifacts/home-visual-identity/summary.json
npm run line:rich-menu:assets -- --check
git diff --exit-code 8e62030c -- public/line/rich-menus src/modules/line/rich-menu/fixtures
```

The Home profile measures document overflow and containment in main content at every requested width. It verifies four mobile grid columns, 44 px minimum link dimensions, visible keyboard focus, SVG loading and decorative accessibility, and bounding boxes that keep artwork inside the link and clear of its text. A first exploratory run also tested desktop containment of the global sidebar. It reported pre-existing screen-reader-only badge spans outside the sidebar's positioning context. The Home profile scopes containment to main, and the standard audit retains its original coverage. The script compares ordered destination hrefs, visible labels, descriptions and tool groups, replacing only known randomly generated fixture identifiers with stable placeholders. Production projections and navigation source remain unchanged.

The audit waits for the Home heading before capturing data. The initial after pass caught the loading screen for one 390 px Patient + ADMIN path. That cell was rechecked with the ready-state wait. The Work layout checks run before navigating to Personal during the multi-role switch probe. Focus verification uses actual Tab traversal, and the 1440 px check verifies viewport fit with the sidebar collapsed.

The final contract comparison matched all 437 link observations across 91 route, role and width combinations. The 387 artwork observations leave the existing overflow, platform governance, and tool-less states intact. This includes the completed recheck of eight mobile and desktop combinations. The audited pages had no page-level horizontal overflow, no containment escapes inside Home, and no undersized link. [Contract evidence](contract.json)

## Review boundaries

Concept D changes are confined to Patient shortcuts and operational Work shortcuts and tool rows. The navigation shell, platform governance, hero, pending work, shared actions and other content sections retain their previous presentation. The existing LINE assets and provider contract are covered by the same exact digest fixture and mocked tests. Phase VI.4 remains a separate provider rollout with the [existing rollback prerequisites](../rich-menu-visual-identity/README.md). LIFF, workspace header, shell navigation and consolidation remain deferred to VI.6–VI.9.

The platform ADMIN comparisons matched in the Home content. The only pixel differences in the 390 px and 1440 px examples occur at the existing animated shell indicators. The restricted Member comparison at 390 px produced identical PNG bytes. Chromium emulation and component assertions provide local evidence. Real mobile browsers, assistive-technology sessions and owner visual acceptance remain separate review steps.

## Local engineering commands

The Windows focused regression passed 1,102 tests in 75 files. An earlier run under concurrent audit/build load hit the existing repository-wide navigation label-scan timeout. The same test passed with the consolidated command below. Lint, type checking, and Git diff whitespace checks passed. No hosted CI run or complete PostgreSQL suite was started for this local-only branch.

```powershell
npm run lint
npm run typecheck
npm run test -- src/lib/artwork src/components/home src/components/app-shell src/modules/line app/app/personal/patient-today-section.test.tsx app/app/personal/patient-personal-home.test.tsx app/app-header-family.test.ts src/modules/patient-self/transport/patient-personal-home-selection.test.ts scripts/mobile-layout --maxWorkers=2
git diff --check 8e62030c
```

The pinned Node 24.22.1 environment on WSL Ubuntu passed 157 tests in 14 files and the production build. Two native Linux renders matched in a separate output directory. The existing test checked those bytes against the Linux fixture. The Windows check also matched all 18 production PNGs, and the current and baseline SHA-256 values match the committed fixture. The artwork sheet reproduced identical bytes on two Windows runs. The standard audit across unrelated routes and hosted CI were outside this local verification run.

```bash
npm run test -- src/lib/artwork src/components/home src/modules/line/rich-menu app/app/personal/patient-personal-home.test.tsx
npm run line:rich-menu:assets -- --output .artifacts/line-verify
npm run line:rich-menu:assets -- --check --output .artifacts/line-verify
NODE_OPTIONS=--max-old-space-size=4096 npm run build
```
