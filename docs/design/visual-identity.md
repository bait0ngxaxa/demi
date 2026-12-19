# DEMI canonical artwork

Concept D — DEMI Branded Artwork is the approved visual direction for the shared artwork and LINE Rich Menu. The supplied Concept D sheet and Patient previews informed the silhouettes, two-layer depth, and label hierarchy. [NHFapp’s artwork and generator](https://github.com/bait0ngxaxa/nhf_employee/tree/bbcf5bc1ce21be0d98df4e443b434117d43b559b) informed the layered geometry, semantic palettes, and offline composition. The DEMI shapes are authored for healthcare destinations and retain the deep green `#0E3C35` brand.

## Artwork anatomy

Use a transparent `0 0 128 128` viewBox with at least eight units clear of all visible marks. Draw a solid, dark underside offset down and right by six to nine units on major objects. Use rounded face geometry and a soft upper-left to lower-right gradient. Reserve darker filled shapes and high-contrast marks for semantic details. Test the silhouette and mark at approximately 26–36 pixels.

| Registry key | File | Family and shape |
| --- | --- | --- |
| `patient-appointment-consultation` | `appointment-check.svg` | Blue, calendar grid and check |
| `patient-appointment-history` | `appointment-history.svg` | Indigo, calendar rows and list tab |
| `patient-wellness-recording` | `wellness.svg` | Rose, pulse and entry mark |
| `patient-medication-review` | `medication.svg` | Teal, bottle and two-tone capsule |
| `patient-care-guidance` | `patient-care.svg` | Emerald, care kit and heart |
| `patient-workspace` | `patient-workspace.svg` | Cyan, individual health profile |
| `osm-community-workspace` | `osm-patients.svg` | Teal, stacked directory with two people |
| `osm-home-visit` | `osm-service.svg` | Leaf green, home and service record |
| `osm-workflow-coordination` | `osm-workspace.svg` | Amber, two-column care board |
| `hospital-operations` | `hospital-workspace.svg` | Steel blue, facility entrance and medical cross |
| `account-linking` | `account-link.svg` | Violet, identity card and chain |

The palette belongs to the artwork. LINE button fields use lighter flat tints, and its account management utility keeps the existing muted settings gear. The Concept D calendar and care-kit silhouettes were retained as visual cues, with new palettes and an individual health-profile card for the Patient workspace. [Artwork contact sheet](../verification/rich-menu-visual-identity/artwork-contact.png).

## Shared asset boundary

Store lowercase kebab-case SVGs in `public/assets/artwork/`. Give each SVG a stable semantic key in [the registry](../../src/lib/artwork/registry.ts). The registry returns local public paths and intrinsic size as plain data. Keep semantic keys independent of displayed copy and permissions.

Use local geometry and filename-prefixed IDs for definitions such as gradients. Consume the assets as separate SVG image documents so repeated uses are isolated. If a future consumer inlines the same file more than once, it must scope IDs per instance. Reject scripts, event attributes, external references, foreign objects, embedded rasters, and text. Keep accessible labels in the consuming surface. To extend the collection, add the SVG and registry entry together, run `npm run test -- src/lib/artwork/registry.test.ts`, and inspect a small raster alongside the existing contact sheet.

## LINE integration

[The illustration loader](../../scripts/line-rich-menu-illustrations.ts) selects artwork by action semantics. Appointment messages use the confirmation calendar. URI actions use intent, with the Hospital or OSM menu context disambiguating `OPEN_WORK_WORKSPACE`. Native switches use the target role's workspace artwork. The manifest uses the catalog and shared layout for action ordering and bounds. The loader rasterizes the local SVG at the requested placement size. The renderer composites flat role surfaces, artwork and measured Pango/HarfBuzz text with the pinned Noto Sans Thai font. The separate footer keeps its original gear, and the informational account status is set in plain text on the canvas.

See the [preview, fixture and rollout instructions](../verification/rich-menu-visual-identity/README.md).

## Phase VI.5 Home destination inventory

The approved Home previews retain the four-column mobile grid, horizontal Patient cards and grouped Work tool lists. Color and depth are confined to the artwork. The [Home mapping](../../src/components/home/home-artwork.ts) reads destination semantics from already-projected links. Hospital and relationship locators stay in the link, while a report scope, appointment tab or contact fragment can select a distinct drawing. Legacy service-task redirects share the service coordination drawing. LINE's type is derived from its original tone table and covers its original eleven keys.

| Projected destination | Visible label | Audience when available | Canonical key |
| --- | --- | --- | --- |
| `/app/personal/appointments?tab=history` | ประวัติการนัดหมาย | Patient | `patient-appointment-history` |
| `/app/family` | ครอบครัวของฉัน | Patient with an eligible family entry | `family-care` |
| `/app/personal/medications` | ยา | Patient | `patient-medication-review` |
| `/app/personal/wellness` | Food & Fitness | Patient | `patient-wellness-recording` |
| `/app/personal#personal-hospital-contact` | ติดต่อเรา | Patient | `hospital-contact` |
| `/app/appointments` | รายการนัดหมาย | OSM, Member, Owner | `patient-appointment-history` |
| `/app/patients` | รายชื่อผู้ป่วย | Member, Owner | `hospital-patient-directory` |
| `/app/services` | จัดบริการ | OSM, Member, Owner | `osm-workflow-coordination` |
| `/app/appointments/new` | นัดหมายใหม่ | Member, Owner | `appointment-create` |
| `/app/users` | ผู้ใช้และสิทธิ์ | Owner | `hospital-user-permissions` |
| `/app/hospitals/settings` | ตั้งค่าโรงพยาบาล | Owner | `hospital-operations` |
| `/app/hospitals/content` | ข่าวสารและความรู้ | Member, Owner | `hospital-reading` |
| `/app/hospitals/contacts` | ติดต่อโรงพยาบาล | Member, Owner with contact access | `hospital-contact` |
| `/app/patients/provision` | นำเข้าผู้ป่วย | Owner | `hospital-patient-import` |
| `/app/hospitals/knowledge` | เผยแพร่ข่าวสาร | Owner | `hospital-publishing` |
| `/app/hospitals/reporting` | รายงานโรงพยาบาล | Member, Owner | `hospital-reporting` |
| `/app/hospitals/reporting?scope=network` | รายงานลูกข่าย | Parent Member or Owner with active Children | `hospital-network-reporting` |
| `/app/hospitals/network` | จัดการลูกข่าย | Parent Owner | `hospital-network-management` |

Home reuses five existing identities and adds eleven. The new drawings use a warm family portrait, blue hospital telephone, plus-marked calendar, teal patient folder, indigo report and report stack, staff card with a shield, amber megaphone and open book, and green spreadsheet import and facility network. The mobile overflow tile `/app/more` keeps its existing ellipsis. Unknown links retain their prior presentation: glyph for mobile/Patient cards and text-only for Work tool rows. Platform system tools retain their existing presentation. Patient + Work accounts see the same artwork for the links already available within each workspace. Restricted workspaces display only projected destinations. The assigned-patient directory can appear in the Work hero or shell, OSM assignment appears in navigation and care flows, and service requests appear in Shared Actions. Those entries sit outside the approved shortcut surfaces.

The [current canonical contact sheet](../verification/visual-identity-consolidation/artwork-contact.png) shows every registered SVG at 128, 32, 40, 48 and 56 px. The [Phase VI.5 sheet](../verification/home-visual-identity/artwork-contact.png) remains the evidence for its 22 drawings.

The [shared Home grid](../../src/components/home/home-shortcut-grid.tsx) reserves the existing 60 px mobile icon surface for the 56 px drawing and uses 40 px artwork within horizontal desktop Patient cards. The [Work tool list](../../src/components/home/work-home-tool-groups.tsx) uses 32 px artwork inside the existing full-row link. [CanonicalArtwork](../../src/components/artwork/canonical-artwork.tsx) renders the registry's local SVG with explicit square dimensions and decorative alternative text. The visible label names the link. Work Home uses its existing system scope to preserve governance presentation. Keep LIFF, workspace headers, sidebar and bottom navigation changes for their respective phases.

## Phase VI.6 Workspace LIFF entry

The public Workspace LIFF entry (`WorkspaceLiffEntryScreen` in [the root entry](../../app/workspace-liff-entry.tsx)) renders before DEMI knows the actor, so it cannot use a Patient, OSM, Hospital or account-linking drawing. It uses one generic identity, `workspace-entry` (`workspace-entry.svg`): a DEMI green application window with a neutral tile grid and an entry arrow. It has no check mark, lock, card, chain or person, so it never suggests sign-in, LINE linking, verified identity, granted access or loaded data. LINE's illustration type keeps its original eleven keys.

| Entry presentation | States | Treatment |
| --- | --- | --- |
| Brand mark (ENTRY-A, 2026-12-10) | All eight | 64 px `workspace-entry` (72 px from `lg`) centred on a 120 px `surface` disc (136 px from `lg`) with a 3 px `line` border; no card. Decorative (`alt=""`, `aria-hidden`), outside the status region. The "DEMI" wordmark sits at the bottom of the screen from `lg` only |
| Progress | `CONTINUING`, `INITIALIZING`, `REDIRECTING` | A quarter `brand` arc spinning on the disc's border track (`motion-safe:animate-spin`), `aria-busy="true"` and the existing five-second slow-loading hint |
| Failure or unavailable | `INIT_FAILED`, `UNAVAILABLE`, `NAVIGATION_INVALID`, `LOOP_STOPPED`, `CONTINUATION_FAILED` | No arc; a 38 px `warning-soft` attention badge with a 3 px `canvas` border at the disc's bottom right, and no busy state. A "ปิดหน้านี้" button (`liff.closeWindow()`) appears only when this document's SDK reported the LINE client |

The copy, live region and heading association are unchanged; ENTRY-A (2026-12-10) removed the panel and added a "ปิดหน้านี้" control shown only in error states inside the LINE client. All five failure states share one restrained warning treatment, keeping their existing meanings and adding no categories. The SVG is a static same-origin file under `/assets/artwork/`. Proxy treats it as a static asset before the document rewrite. The Home grid, Work tools, workspace headers, sidebar, bottom navigation and Account LIFF keep their existing presentation. See [the verification record](../verification/workspace-liff-visual-identity/README.md).

## Phase VI.7 Workspace headers

The header family keeps four separate jobs. Phase VI.7 adds decorative artwork to three of them and does not merge them.

| Component | Job | Artwork |
| --- | --- | --- |
| [`HomeHero`](../../src/components/home/home-hero.tsx) | Title of `/app` and `/app/personal`, Hospital subtitle or switch row, next appointment or primary action | Optional `artwork`: 42 px on a 60 px raised tile, 44 px on 64 px from `sm`, beside the title and Hospital subtitle only |
| [`PageHeader`](../../src/components/ui/page-header.tsx) | Content header: title, description, desktop breadcrumbs, context, actions; first renders the `MobileTopBar` | Optional `artwork`: 36 px on a 52 px raised tile, 40 px on 56 px from `lg`, beside the title only. Callers opt in. Without it, the module's 24 px line glyph sits on a 44 px tile (48 px from `lg`). |
| [`AppHeader`](../../src/components/app-shell/app-header.tsx) | Mobile/tablet root-screen bar: DEMI wordmark and workspace label, 56 px, sticky | 32 px `workspace-entry` beside the wordmark, Personal workspace only |
| `MobileTopBar` | Up/Close and title on stack and flow screens (ADR-0036) | None |

HEADER-H1 (2026-12-19) added the raised tiles, the glyph tile and the background circles; [`header-depth.tsx`](../../src/components/ui/header-depth.tsx) draws them. The glyph comes from the pathname through `getMoreNavigationIcon`, or from the `icon` prop. Artwork is still never chosen from the pathname.

[The header artwork module](../../src/components/artwork/workspace-header-artwork.ts) owns every choice. It reads state the page already projected. It never reads copy, pathnames or `actor.roles` order, and it grants nothing.

| Context | Artwork |
| --- | --- |
| Personal Home | `patient-workspace`, the workspace rather than a Patient's medical status |
| Work Home, selected Hospital where the actor is not an active OSM | `hospital-operations`. A selectable area is an active direct membership or an active OSM relationship (ADR-0013), so this is a Hospital membership. |
| Work Home, selected Hospital where the actor is an active OSM, only care actions | `osm-workflow-coordination`, the LINE OSM work menu's identity |
| Work Home, an OSM relationship and a Hospital-only action at one Hospital | `workspace-entry`. Hospital roles and OSM are exclusive, so this is a conflicting record. |
| Work Home `none` (restricted, unavailable or only shared work) | `workspace-entry` |
| Work Home `system` (Platform governance) | None. The original hero is unchanged. |
| Mobile root `AppHeader`, Personal workspace | `workspace-entry` |
| Mobile root `AppHeader`, `work` or unresolved | None. The client context cannot tell governance from operational work. |

Module headers use the `MODULE_HEADER_ARTWORK` key that their Home shortcut, or LINE action, already uses. Detail, form, import-step, assessment, recovery, confirmation and error headers have no artwork; they show the glyph tile. `PageHeaderSkeleton`, `DirectorySkeleton`, `FormSkeleton` and `HomeHeroSkeleton` take an opt-in `artwork` flag. It reserves the same blank tile ([shared sizes](../../src/components/artwork/header-artwork-size.ts)) and never shows an identity before the context is known. No artwork was added; the registry stays at 23 drawings. The [module header inventory](../verification/workspace-header-visual-identity/module-header-inventory.md) lists every integrated route, and the [verification record](../verification/workspace-header-visual-identity/README.md) holds the browser evidence.

## Phase VI.8 Compact navigation

Hybrid Navigation shows Concept D in the desktop sidebar and the mobile bottom navigation without changing their layout. Navigation stays clear first: only the current item changes.

| State | Presentation |
| --- | --- |
| Inactive item | Existing line glyph |
| Current item with a compact identity | Compact drawing, 24 px, inside the 20 px glyph slot |
| Current item without one (Work Home, utilities, Platform governance, unmapped) | Existing glyph |
| Pending navigation | Existing spinner and announcement (desktop: after the label; mobile: replaces the icon) |
| Pending action | Existing `ActionRequiredDot`, unmoved |

The current fill, text colour, weight and `aria-current` are unchanged, so the current item reads the same without the drawing or without colour.

**Compact variants.** [The compact registry](../../src/lib/artwork/compact-registry.ts) registers 17 variants of existing canonical identities in `public/assets/artwork-compact/`. Each keeps its canonical key and file name. A compact drawing uses a `0 0 32 32` grid with 2 units clear, a dark underside offset 2 units, a flat face, and only colours from its canonical drawing, with no gradients. Draw marks at 1.5–2.4 units with round caps, and check them at 20, 24, 26 and 32 px on the active fill and on white (`npm run artwork:compact-contact-sheet`). Add a variant only for an identity that a navigation destination uses. See the [inventory](../verification/navigation-visual-identity/compact-artwork-inventory.md).

**Mapping.** [`resolveNavigationArtwork`](../../src/components/artwork/navigation-artwork.ts) maps the projected href to an identity after projection. It never reads labels, glyph names or permissions, and never changes the href or the current state. The Work Home `/app` keeps its glyph because it is also the Platform governance Home. "ข้อมูลสุขภาพ" keeps its glyph because no identity is justified yet. See the [semantic mapping](../verification/navigation-visual-identity/semantic-mapping-inventory.md).

**Surfaces.**

| Surface | Treatment |
| --- | --- |
| [`AppSidebar`](../../src/components/app-shell/app-sidebar.tsx) expanded list and collapsed rail | `NavigationList activeArtwork`. Rows stay 40 px, the label offset and dot position are unchanged, the rail icon stays centred |
| Desktop brand row | 32 px `workspace-entry` beside the wordmark in the Personal workspace only, the Phase VI.7 `AppHeader` rule. Work, Platform governance and the collapsed rail keep the original row, still 72 px |
| [`MobileBottomNavigation`](../../src/components/app-shell/mobile-bottom-navigation.tsx) | Current tab only. The bar stays 64 px with the same tabs, labels and links |
| `WorkspaceSwitch`, mobile More hub, `MobileTopBar` | Unchanged. `NavigationList` artwork is opt-in, and the More hub has its own component |

[`NavigationIcon`](../../src/components/app-shell/navigation-icon.tsx) is the one icon slot both surfaces share. [`CompactNavigationArtwork`](../../src/components/artwork/compact-navigation-artwork.tsx) renders a decorative `img` (`alt=""`, `aria-hidden`, 24 × 24, `-m-0.5`) that is never focusable. The ordinary browser and Workspace LIFF use the same components. See the [verification record](../verification/navigation-visual-identity/README.md).

## Current contract and contributor guide

Dependency direction is **canonical semantic identity → presentation variant → consumer**. The [canonical registry](../../src/lib/artwork/registry.ts) owns the 23 semantic keys and local full assets. The compact registry provides 17 variants keyed by those same identities. The LINE renderer accepts only the eleven identities in its illustration tone table. Each consumer selects from its own trusted inputs. Navigation projection, active-state matching and authorization run independently of artwork selection.

| Consumer | Variant | Display size | Selection |
| --- | --- | --- | --- |
| LINE Rich Menu | Full | Renderer placement geometry | Catalog action intent and menu role |
| Home shortcuts | Full | 56 px below `lg`, 40 px for desktop Patient cards | Projected destination, including meaningful query or fragment |
| Work tool rows | Full | 32 px | Projected destination in an operational group |
| Workspace LIFF entry | Full | 64 px, 72 px from `lg` | Public entry state always uses `workspace-entry` |
| HomeHero | Full | 42 px, 44 px from `sm`, on a raised tile | Trusted Personal or Work context |
| PageHeader | Full | 36 px, 40 px from `lg`, on a raised tile | Explicit module opt-in |
| Mobile root AppHeader | Full | 32 px in a 56 px bar | Personal workspace only |
| Desktop brand | Full | 32 px in an expanded 72 px row | Personal workspace only |
| Desktop sidebar and collapsed rail | Compact | 24 px drawing in the 20 px glyph slot | Active, supported projected destination |
| Mobile bottom tabs | Compact | 24 px drawing in the 20 px glyph slot | Active, supported projected destination |

1. Reuse a key when the destination has the same meaning across surfaces. Create a canonical key when the user task or destination is distinct and the current drawings would mislead. Keep appointment check separate from appointment history, network reporting from Hospital reporting, OSM assigned patients from the Hospital directory, health information from wellness, and Patient services from operational coordination.
2. Put a new full SVG in `public/assets/artwork/` and register its semantic key and file in `registry.ts`. Use a self-contained 128-unit canvas with 8 units clear. Use the 32-unit canvas with 2 units clear for a compact drawing. Both reserve the same proportion of their canvas. For compact artwork, use the canonical file name and palette and add the existing key to `compact-registry.ts`. Add a compact variant when a supported active navigation destination needs it and the drawing remains readable at 24 px.
3. An approved module landing should opt in through `MODULE_HEADER_ARTWORK`. If its loading boundary supports the same landing, reserve the artwork tile in the skeleton using the `artwork` prop. Shared skeletons serving detail, transactional or flow screens keep the default glyph tile.

   ```tsx
   <PageHeader title="รายงานโรงพยาบาล" artwork={MODULE_HEADER_ARTWORK.hospitalReporting} />
   <CanonicalArtwork artwork="hospital-contact" className="size-8 shrink-0" size={32} />
   ```

4. For an approved Home shortcut, extend `resolveHomeArtwork` using the already projected href. Use the existing cards and rows for rendering. For navigation, extend `resolveNavigationArtwork` only when the already projected destination has a registered compact variant. `NavigationIcon` handles the current-item gate and glyph fallback. Keep artwork decorative and static, retain explicit dimensions, and leave the visible label or link accessible name in charge.
5. Keep the glyph for inactive items, utilities, unsupported destinations and ambiguous Work Home navigation. Keep platform governance, `MobileTopBar`, transactional and detail headers, the workspace switch and Mobile More outside the artwork opt-ins. The restricted Work Home hero uses its existing neutral mark. Network reporting uses full artwork on its landing and Home shortcut and has no separate navigation item or compact variant.
6. Run the registry, contact-sheet, surface mapping and affected header or navigation tests. Use the declared mobile-layout profiles for responsive or accessibility changes, including collapsed desktop and pending navigation when relevant. Capture with synthetic accounts and the disposable database. Reserve separate manifest-managed output and comparison directories under `.artifacts/`. Keep current-state assertions and historical before/after evidence tied to their own contracts. [Mobile layout audit](../engineering/MOBILE_LAYOUT_AUDIT.md)
7. Review LINE asset changes separately with the deterministic fixture and offline preview workflow. Preserve the eleven-key boundary unless the LINE scope explicitly changes. Artwork work in the app does not require regenerating provider images or running provider operations. [LINE Rich Menu evidence](../verification/rich-menu-visual-identity/README.md)

Run `npm run artwork:contact-sheet` and `npm run artwork:compact-contact-sheet` to generate both [current sheets](../verification/visual-identity-consolidation/) directly from the registries. Use the lockfile-pinned Sharp native renderer (libvips and librsvg) with a monospace font available to its SVG text renderer. Exact PNG reproduction requires the same OS, native renderer and installed font configuration. The compact sheet shows 20, 24, 26 and 32 px on white and the active fill. Phase-specific sheets remain with their original evidence.
