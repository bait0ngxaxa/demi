# Navigation semantic mapping

[`resolveNavigationArtwork`](../../../src/components/artwork/navigation-artwork.ts) maps a projected destination href to a compact identity. It is applied after `projectApplicationNavigation` and `projectMobileNavigation`, and only to a link the existing resolvers already mark current: `resolveActiveNavigationHrefs` in the sidebar, `resolveActiveMobileTabId` in the bottom navigation. It reads the item's own href, never the pending-action override, a label, a glyph name or a permission, and it never changes the href.

## Mapped destinations

| Destination href | Identity | Where it appears |
| --- | --- | --- |
| `/app/personal` | `patient-workspace` | Customer "หน้าหลัก" menu, Personal home tab |
| `/app/personal/appointments` | `patient-appointment-history` | Customer "นัดหมาย" menu and tab (the same key as its Phase VI.7 page header) |
| `/app/personal/appointments?tab=history` | `patient-appointment-history` | "ประวัติการนัดหมาย" |
| `/app/personal/care` | `patient-care-guidance` | Customer "บริการ" menu and tab |
| `/app/personal/wellness` | `patient-wellness-recording` | "Food & Finess" |
| `/app/personal/medications` | `patient-medication-review` | "ยา" |
| `/app/personal#personal-hospital-contact` | `hospital-contact` | "ติดต่อเรา" |
| `/app/family` | `family-care` | "ครอบครัวของฉัน", "ครอบครัวและผู้ดูแล" |
| `/app/appointments` | `patient-appointment-history` | "รายการนัดหมาย", Work appointments tab |
| `/app/appointments/new` | `appointment-create` | "นัดหมายใหม่" |
| `/app/patients/assigned` | `osm-community-workspace` | OSM "ผู้ป่วยที่ดูแล", OSM patients tab |
| `/app/patients` | `hospital-patient-directory` | Hospital "รายชื่อผู้ป่วย", Hospital patients tab |
| `/app/services` | `osm-workflow-coordination` | "จัดบริการ" menu and tab |
| `/app/patients/provision` | `hospital-patient-import` | "นำเข้าผู้ป่วย" |
| `/app/hospitals/reporting` | `hospital-reporting` | "รายงานโรงพยาบาล", Work reports tab |
| `/app/users` | `hospital-user-permissions` | "ผู้ใช้และสิทธิ์" |
| `/app/hospitals/knowledge` | `hospital-publishing` | "เผยแพร่ข่าวสาร", Work Hospital tab when it opens publishing |
| `/app/hospitals/content` | `hospital-reading` | "ข่าวสารและความรู้" |
| `/app/hospitals/network` | `hospital-network-management` | "จัดการลูกข่าย" |
| `/app/hospitals/contacts` | `hospital-contact` | "ติดต่อโรงพยาบาล", Work Hospital tab when it opens contacts |

## Destinations that keep their glyph

| Destination | Reason |
| --- | --- |
| `/app` Work Home ("หน้าหลัก", tab "หน้าแรก") | It is also the Platform governance Home. The client cannot tell the two apart, the same rule as the Phase VI.7 `AppHeader` (owner decision, VI.8). |
| `/app/admin/*` (hospitals, reporting, onboarding, recovery, support) | Platform governance stays outside the redesign. |
| `/app/personal/health` "ข้อมูลสุขภาพ" | No justified identity yet. `patient-workspace` already marks the Personal Home (owner decision, VI.8). |
| `/app/more` ("โปรไฟล์", "เพิ่มเติม"), `/app/settings`, `/app/support`, `/app/personal/profile`, `/app/hospitals/settings` | Utility and account destinations |
| `/app/personal/services`, `/app/personal/measurements`, `/app/personal/news`, `/app/personal/knowledge`, `/app/patients/assign-osm`, `/app/patients/service-requests`, `/app/workforce` | No compact identity with a navigation consumer. A generic default would hide a wrong meaning. |
| WorkspaceSwitch (ส่วนตัว / งาน) | A workspace selector, not module navigation. Its glyphs are unchanged. |
| Mobile More hub rows | Out of scope. `MoreMenuNavigation` does not call the resolver. |

## Destinations that share a glyph

| Shared glyph | Destinations kept apart by href |
| --- | --- |
| `care` | `/app/personal/health` (glyph), `/app/personal/care` (`patient-care-guidance`), `/app/services` (`osm-workflow-coordination`) |
| `patients` | `/app/patients/assigned` (`osm-community-workspace`), `/app/patients` (`hospital-patient-directory`) |
| `reports` | `/app/hospitals/reporting` (`hospital-reporting`), `/app/admin/reporting` (glyph) |
| `home` | `/app/personal` (`patient-workspace`), `/app` (glyph) |
| `hospital` | `/app/hospitals/knowledge` and `/app/hospitals/contacts` on the Work Hospital tab, `/app/admin/hospitals` (glyph) |

## Query and fragment rules

- `/app/personal/appointments` with no `tab`, or with `tab=history`, is mapped. Any other tab keeps the glyph.
- `/app/hospitals/reporting` with any `scope` keeps the glyph. Network reporting is not borrowed from the Hospital report.
- Legacy `task` modes keep the glyph, except `/app/patients?task=service` and `/app/patients/assigned?task=followup|screening`, which are service redirects.
- Other parameters, such as a Hospital locator, do not change a destination's identity. The href is never rewritten.
- A fragment is part of the identity only for `/app/personal#personal-hospital-contact`.
- Siblings are never prefix-matched. For example, `/app/personal` does not match `/app/personalx`, and `/app/patients/provision` does not match `/app/patients/provisional`.

[`navigation-artwork.test.ts`](../../../src/components/artwork/navigation-artwork.test.ts) covers each rule. [`navigation-artwork-contract.test.ts`](../../../src/components/app-shell/navigation-artwork-contract.test.ts) runs the real projections for Patient, OSM, Hospital Member, Hospital Owner, Parent network Owner, Patient + OSM, Patient + Hospital Member, Patient + Platform Admin and Platform Admin. It pins every identity-bearing destination and tab in a declared table.
