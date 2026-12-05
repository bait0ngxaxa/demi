# Compact navigation artwork inventory

Phase VI.8 adds 17 compact drawings in [`public/assets/artwork-compact/`](../../../public/assets/artwork-compact/). Together they are 9,286 bytes (committed). Each one is a presentation variant of an existing canonical identity in [the registry](../../../src/lib/artwork/registry.ts). It keeps that identity's key and file name and is registered in [the compact registry](../../../src/lib/artwork/compact-registry.ts). The 23 canonical drawings are unchanged ([asset digests](asset-digests.json)).

| Compact file | Canonical key | Bytes | Compact geometry | Navigation consumers |
| --- | --- | --- | --- | --- |
| `patient-workspace.svg` | `patient-workspace` | 586 | Cyan profile card: tab, person, two rows | Personal Home: customer "หน้าหลัก" and the Personal home tab |
| `appointment-history.svg` | `patient-appointment-history` | 650 | Indigo calendar, two rows and list tab | Patient "นัดหมาย", "ประวัติการนัดหมาย"; Work "รายการนัดหมาย" and appointments tab |
| `patient-care.svg` | `patient-care-guidance` | 456 | Emerald care kit with heart | Patient "บริการ" (`/app/personal/care`) menu and tab |
| `wellness.svg` | `patient-wellness-recording` | 521 | Rose card, pulse line and entry mark | "Food & Finess" (`/app/personal/wellness`) |
| `medication.svg` | `patient-medication-review` | 536 | Teal bottle with label band and capsule | "ยา" (`/app/personal/medications`) |
| `family-care.svg` | `family-care` | 561 | Amber card, adult, child and small heart | "ครอบครัวของฉัน" and "ครอบครัวและผู้ดูแล" (`/app/family`) |
| `hospital-contact.svg` | `hospital-contact` | 553 | Blue card, handset and cross badge | "ติดต่อเรา" (Personal Home contact section), "ติดต่อโรงพยาบาล" |
| `osm-patients.svg` | `osm-community-workspace` | 527 | Teal stacked directory with two people | OSM "ผู้ป่วยที่ดูแล" menu and patients tab |
| `hospital-patient-directory.svg` | `hospital-patient-directory` | 485 | Teal-green list of three people rows | Hospital "รายชื่อผู้ป่วย" menu and patients tab |
| `osm-workspace.svg` | `osm-workflow-coordination` | 652 | Amber two-column care board with check | "จัดบริการ" menu and tab |
| `appointment-create.svg` | `appointment-create` | 668 | Blue calendar with plus badge | "นัดหมายใหม่" |
| `hospital-patient-import.svg` | `hospital-patient-import` | 486 | Green card, down arrow into tray | "นำเข้าผู้ป่วย" |
| `hospital-reporting.svg` | `hospital-reporting` | 443 | Indigo card with three bars | "รายงานโรงพยาบาล" |
| `hospital-user-permissions.svg` | `hospital-user-permissions` | 573 | Blue card, person and checked shield | "ผู้ใช้และสิทธิ์" |
| `hospital-publishing.svg` | `hospital-publishing` | 528 | Amber card with megaphone | "เผยแพร่ข่าวสาร" (`/app/hospitals/knowledge`) |
| `hospital-reading.svg` | `hospital-reading` | 487 | Amber card with open book | "ข่าวสารและความรู้" (`/app/hospitals/content`) |
| `hospital-network-management.svg` | `hospital-network-management` | 574 | Green card, parent node over two children | "จัดการลูกข่าย" |

## Design system

- **Grid:** `0 0 32 32`, `width` and `height` 32, at least 2 units clear on every side.
- **Layers:** a dark underside offset by 2 units down and right, a flat face, then semantic marks.
- **Colour:** flat fills only, no gradients. Every colour is taken from the canonical drawing of the same identity, which the test checks. The face uses the darker stop of the canonical face gradient, so it stays visible on the `#dceee9` active fill.
- **Strokes:** 1.5–2.4 units with round caps, so marks stay at least 1.1 px wide at 24 px.
- **Contrast:** the darkest and lightest tenth of each drawing's opaque pixels differ by at least 3:1.
- **Content:** only `svg`, `rect`, `path`, `circle` and `g`. No text, raster, reference, script, comment, CDATA or external resource.

[`compact-registry.test.ts`](../../../src/lib/artwork/compact-registry.test.ts) checks the structure, local-only content, palette inheritance, safe area, painted area and contrast of every file. [`compact-contact-sheet.test.ts`](../../../src/lib/artwork/compact-contact-sheet.test.ts) renders the sheet twice, requires identical bytes, and checks that every drawing marks its cell at 20, 24, 26 and 32 px.

![Compact artwork contact sheet](compact-artwork-contact.png)

Regenerate with `npm run artwork:compact-contact-sheet`. Each row shows the canonical drawing at 56 px, then the compact drawing at 20, 24, 26 and 32 px on the active fill and on white. Earlier phase sheets are unchanged.

## Identities without a compact variant

`workspace-entry` is used whole at 32 px in the desktop brand row, as in the Phase VI.7 `AppHeader`. `hospital-operations`, `account-linking`, `osm-home-visit`, `patient-appointment-consultation` and `hospital-network-reporting` have no navigation consumer, so they have no variant. Network reporting has no navigation entry. Its href would only come from a Home link.
