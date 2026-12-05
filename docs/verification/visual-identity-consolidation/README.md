# DEMI Visual Identity · Phase VI.9

The reviewed VI.8 head was `2b14bf1efbaf9eca64bdcbd7277bce0464d07d57`. GitHub marked [PR #85](https://github.com/bait0ngxaxa/demi/pull/85) merged, and the merge commit and remote `main` both resolved to `9841393e97262f9aba3cf6359b9d6f2f5b984660`. The canonical and compact artwork, LINE PNGs and deterministic fixtures match across these two revisions and VI.9.

- [Current artwork and contributor contract](../../design/visual-identity.md#current-contract-and-contributor-guide)
- [Consumer implementation inventory](consumer-inventory.md)
- [Technical debt and operational handoff](technical-debt-closure.md)
- [SHA-256 for all protected assets and fixtures](asset-integrity.json)
- [Browser case counts, comparison facts and raw summary digests](browser-results.json)
- [Canonical contact sheet](artwork-contact.png) and [compact contact sheet](compact-artwork-contact.png)
- Network reporting screenshots at [390 px](network-reporting-390.png) and [1440 px with the Sidebar collapsed](network-reporting-1440-collapsed.png)
- [Targeted visual CI](../../engineering/MOBILE_LAYOUT_AUDIT.md#targeted-visual-regression-in-ci)

## Evidence scope

The 23 semantic identities have 23 full-size and 17 compact SVG files. The 18 LINE PNGs use an explicit eleven-key canonical subset. The two deterministic LINE fixture files and all 58 production image files retain their Git blob bytes. No production LINE command, deployment or real-device LINE UAT was performed.

Historical evidence remains with [VI.1–VI.4 Rich Menu](../rich-menu-visual-identity/README.md), [VI.5 Home](../home-visual-identity/README.md), [VI.6 Workspace LIFF entry](../workspace-liff-visual-identity/README.md), [VI.7 Header](../workspace-header-visual-identity/README.md) and [VI.8 Navigation](../navigation-visual-identity/README.md). The original Header browser evidence has 136 cases. VI.9 adds one role-route across four widths.

The contact sheets were generated twice with the two documented npm scripts. Both reproductions were byte-identical on Windows with Sharp 0.35.3, libvips 8.18.3, librsvg 2.62.3 and the local monospace font resolution.

## Reproduce the browser runs

Use the [disposable setup](../../engineering/MOBILE_LAYOUT_AUDIT.md#running-it). The VI.9 local runs used Node 24.22.1, Playwright 1.58.2, Chrome 158.0.8127.108 and the repository's disposable PostgreSQL. All five profiles used the same application source. They ran serially, with no heavy suites or other browser audits during the mocked LIFF captures.

```powershell
npm run test:db:up
npm run prisma:migrate:test
npm run test:mobile:layout -- --navigation --liff --output .artifacts/vi9-navigation-liff
npm run test:mobile:layout -- --header --liff --output .artifacts/vi9-header-liff
npm run test:mobile:layout -- --navigation --output .artifacts/vi9-navigation
npm run test:mobile:layout -- --header --output .artifacts/vi9-header-confirmed
npm run test:mobile:layout -- --home --output .artifacts/vi9-home
node scripts/compare-navigation-visual-audits.mjs --same-presentation --liff .artifacts/vi9-navigation/summary.json .artifacts/vi9-navigation-liff/summary.json
node scripts/compare-header-visual-audits.mjs --same-presentation --liff .artifacts/vi9-header-confirmed/summary.json .artifacts/vi9-header-liff/summary.json
npm run test:db:down
```

The repeat used separate output directories, with database teardown in a cleanup block. The first ordinary Header run recorded 139 successful cases and one failed breadcrumb assertion. The check initially included a decorative separator in visible text. The corrected query reads the actual links and current breadcrumb label.

The desktop-only recheck followed inspection of a screenshot captured during a Sidebar width transition. The same 1440 px cases were repeated after adding a settled rail width check:

```powershell
npm run test:mobile:layout -- --header --liff --desktop --output .artifacts/vi9-header-liff-desktop
npm run test:mobile:layout -- --header --desktop --output .artifacts/vi9-header-desktop
npm run test:mobile:layout -- --home --desktop --output .artifacts/vi9-home-desktop
```

| Browser profile | Result |
| --- | --- |
| Home | 91/91. The prior ordinary Home evidence and current capture match for 437 links, including 387 with artwork. |
| Header | 140/140. The parent-network Owner case confirms the network URL, correct artwork, stack classification, mobile Up target and desktop breadcrumbs. |
| Navigation | 104/104, including 26 collapsed rails and both pending captures. |
| Mocked LIFF Header | 92/92. All matched ordinary cases retained the same measured header heights and artwork. |
| Mocked LIFF Navigation | 14/14. Compared equal to the ordinary subset, including current illustrated Patient, OSM and Hospital tabs and the Work Home glyph. |
| Focused desktop recheck | Header 35/35 ordinary and 23/23 mocked LIFF, plus Home 13/13. All 71 rail captures measured 72 px. The 23 stable desktop Header pairs matched. |

Every run above had zero overflow, escape, stale allowlist or error results. Each output manifest was checked against its raw capture directory.

The previous five standard CI jobs all succeeded on the reviewed VI.8 head. The VI.9 branch stays local by instruction, so hosted CI and the targeted workflow have no VI.9 run. [Historical VI.8 Actions run](https://github.com/bait0ngxaxa/demi/actions/runs/47497193522)

## Local engineering checks

| Command | Result |
| --- | --- |
| `npm run test -- scripts/compare-header-visual-audits.test.mjs scripts/compare-navigation-visual-audits.test.mjs scripts/compare-home-visual-audits.test.mjs scripts/artifact-output-path.test.mjs scripts/evidence-cleanup.test.mjs scripts/mobile-layout-route-coverage.test.mjs scripts/mobile-layout-containment.test.mjs` | 94/94 tests in seven files. |
| `npm run test -- src/lib/artwork src/components/home/home-artwork.test.ts src/components/artwork src/components/app-shell/navigation-artwork-contract.test.ts app/app/module-header-artwork.test.ts src/modules/line/rich-menu/assets.test.ts` | 161/161 tests in eleven files, including the deterministic Rich Menu image assertions. |
| `npm run test -- --maxWorkers=3` | Full unit suite passed, 8,268/8,268 tests in 735 files. |
| `npm run test:integration:focused -- tests/integration/hospital-reporting.integration.test.ts` | 11/11 tests on disposable PostgreSQL. |
| `npm run test:integration:focused -- tests/integration/network-report-export.integration.test.ts` | 7/7 tests on disposable PostgreSQL. Cleanup completed. The complete PostgreSQL suite remains for hosted CI. |
| `npm run lint` and `npm run typecheck` | Passed. The lint guard reported 354 existing reviewed reads and five pre-existing follow-ups. |
| `npm run line:rich-menu:assets -- --check` | Passed. All 18 committed PNGs matched the deterministic renderer. Check mode writes no PNGs. |
| `npm ci --no-audit --no-fund`, `npm run prisma:generate`, `npm run build` | Passed in a clean index snapshot without developer environment files. With `NODE_OPTIONS=--max-old-space-size=4096`, Next.js 16.4.5 compiled, typechecked and generated 61/61 static pages. |
| `actionlint .github/workflows/visual-regression.yml` | Passed with 1.7.12. Workflow execution still requires a hosted run. |
| `git diff --check 9841393e97262f9aba3cf6359b9d6f2f5b984660` | Passed. |

The historical comparators replayed 136 Header and 104 Navigation cases from the committed VI.7 and VI.8 summaries. VI.6 ordinary and mocked Home evidence replayed 91 cases. The current Home comparison matches those ordinary link labels, destinations, ordering and grouping. The previous evidence was preserved.

## Independent acceptance work

Owner visual acceptance and Android/iOS LINE UAT remain open. Legacy OSM login-return remediation requires a separate lifecycle decision. The Phase VI.4 controlled provider rollout and preparation and approval of its rollback plan remain separate operational work. [Workspace LIFF UAT](../../operations/LINE_WORKSPACE_LIFF_UAT.md) · [LINE rollout and rollback prerequisites](../rich-menu-visual-identity/README.md#phase-vi4--ข้อกำหนดก่อน-rollout)
