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

Store lowercase kebab-case SVGs in `public/assets/artwork/`. Give each SVG a stable semantic key in [the registry](../../src/lib/artwork/registry.ts). The registry returns local public paths and intrinsic size as plain data, so web and LIFF can later use the same files via image URLs. Those integrations are deferred. Keep semantic keys independent of displayed copy and permissions.

Use local geometry and filename-prefixed IDs for definitions such as gradients. Consume the assets as separate SVG image documents so repeated uses are isolated. If a future consumer inlines the same file more than once, it must scope IDs per instance. Reject scripts, event attributes, external references, foreign objects, embedded rasters, and text. Keep accessible labels in the consuming surface. To extend the collection, add the SVG and registry entry together, run `npm run test -- src/lib/artwork/registry.test.ts`, and inspect a small raster alongside the existing contact sheet.

## LINE integration

[The illustration loader](../../scripts/line-rich-menu-illustrations.ts) selects artwork by action semantics. Appointment messages use the confirmation calendar. URI actions use intent, with the Hospital or OSM menu context disambiguating `OPEN_WORK_WORKSPACE`. Native switches use the target role's workspace artwork. The manifest uses the catalog and shared layout for action ordering and bounds. The loader rasterizes the local SVG at the requested placement size. The renderer composites flat role surfaces, artwork and measured Pango/HarfBuzz text with the pinned Noto Sans Thai font. The separate footer keeps its original gear, and the informational account status is set in plain text on the canvas.

See the [preview, fixture and rollout instructions](../verification/rich-menu-visual-identity/README.md).
