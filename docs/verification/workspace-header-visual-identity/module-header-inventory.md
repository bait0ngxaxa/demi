# Phase VI.7 module header inventory

Each primary module landing page passes its own `MODULE_HEADER_ARTWORK` key to `PageHeader`. The key reuses the drawing that the same destination already has as a Home shortcut, or as a LINE action when it has no Home tile. [`app/app/module-header-artwork.test.ts`](../../../app/app/module-header-artwork.test.ts) fails when any other header gains artwork, a declared header loses its key, a declared route resolves to a flow screen, or another loading screen reserves the artwork square.

Screen kind is the mobile kind from `resolveMobileScreenKind` with the tabs that actor really gets (ADR-0036). It does not change in this phase.

| Route | Header title | Purpose | Key → file | Screen kind | Why it is included | Loading square |
| --- | --- | --- | --- | --- | --- | --- |
| `/app/personal/appointments` | นัดหมาย | Patient appointment hub | `patientAppointments` → `appointment-history.svg` | root | Patient tab destination; same drawing as the Home "ประวัติการนัดหมาย" tile | Yes |
| `/app/personal/wellness` | สุขภาพ | Patient self-recorded health | `patientWellness` → `wellness.svg` | stack | LINE wellness entry and Home tile destination | No (text-only loading) |
| `/app/personal/medications` | ยาของฉัน | Patient medications | `patientMedications` → `medication.svg` | stack | LINE medication entry and Home tile destination | Yes |
| `/app/personal/care` | บริการ | Patient services hub | `patientCare` → `patient-care.svg` | root | Patient tab destination; LINE `OPEN_PATIENT_CARE` drawing | Yes |
| `/app/family` | ครอบครัวและผู้ดูแล | Family and caregivers | `family` → `family-care.svg` | stack | Home tile destination | No: `family/loading.tsx` also serves `/app/family/invitations` |
| `/app/patients/assigned` | ผู้ป่วยที่รับผิดชอบ | OSM assigned directory | `osmAssignedPatients` → `osm-patients.svg` | root (OSM tab) | LINE `OPEN_OSM_ASSIGNED_PATIENTS` drawing | Yes, via `patients/loading.tsx` |
| `/app/appointments` | รายการนัดหมาย | Work appointment list | `workAppointments` → `appointment-history.svg` | root | Work tab and Home tile destination | Yes |
| `/app/services` | จัดบริการ | Care coordination | `serviceCoordination` → `osm-workspace.svg` | root | Work tab and Home tile destination | Yes |
| `/app/patients` | รายชื่อผู้ป่วย | Hospital Patient directory | `hospitalPatientDirectory` → `hospital-patient-directory.svg` | root | Hospital tab and Home tile destination | Yes |
| `/app/hospitals/reporting` | รายงานโรงพยาบาล | Hospital report | `hospitalReporting` → `hospital-reporting.svg` | stack | Home tile destination | No: `reporting/loading.tsx` also serves `/export` |
| `/app/hospitals/reporting?scope=network` | รายงานโรงพยาบาล | Network Children summary | `hospitalNetworkReporting` → `hospital-network-reporting.svg` | stack | Home "รายงานลูกข่าย" tile destination | No (shared loading) |
| `/app/users` | ผู้ใช้และสิทธิ์ | Users and permissions | `hospitalUsers` → `hospital-user-permissions.svg` | stack | Owner Home tile destination | Yes |
| `/app/hospitals/knowledge` | ข่าวสารและความรู้ | Hospital publishing | `hospitalPublishing` → `hospital-publishing.svg` | stack | Owner Home tile destination | No: also serves `/new` and `/[contentId]` |
| `/app/hospitals/content` | ข่าวสารและสื่อความรู้ | Staff reading list | `hospitalReading` → `hospital-reading.svg` | stack | Home tile destination | No loading file |
| `/app/hospitals/network` | จัดการลูกข่าย | Child network management | `hospitalNetworkManagement` → `hospital-network-management.svg` | stack | Parent Owner Home tile destination | No loading file |
| `/app/patients/provision` | นำเข้าผู้ป่วย | Patient import landing (workspace and no-Hospital notice) | `hospitalPatientImport` → `hospital-patient-import.svg` | stack | Owner Home tile destination and LINE provisioning entry. Import steps run in its dialog, which stays plain | Yes |

## Intentionally plain

| Surface | Reason |
| --- | --- |
| Patient detail (`/app/patients/[relationshipId]`) and its records, programs, rounds, screenings, follow-ups, goals, evidence, assignment and profile | Detail or sensitive record views (section 16) |
| Every `new` and `edit` flow, `/app/personal/password`, `/app/personal/profile/[relationshipId]`, baseline and round step pages | Flow screens and forms |
| `/app/appointments/new` patient picker, appointment detail pages | Transactional steps and detail |
| `/app/hospitals/reporting` Parent → Child report view, `/app/hospitals/reporting/export` | Drill-down and export step of the reporting module |
| `/app/patients/activation`, `/app/patients/assign-osm`, `/app/patients/service-requests`, `/app/workforce/**` | Secondary operational tools reached from a module, not module landings |
| `/app/hospitals/settings`, `/app/hospitals/contacts`, `/app/hospitals/contact` | Settings and contact maintenance (not listed as a candidate) |
| Platform administration (`/app/admin/**`), `/app/more`, `/app/settings/**`, `/app/support/**`, `/app/line/account` | Governance, account and support surfaces outside the module scope |
| Error boundaries, `not-found` pages, recovery and confirmation states, the unavailable-Patient Personal Home | Failure and recovery screens |
| `MobileTopBar`, sidebar, bottom navigation, workspace switch | Out of scope; the top bar never carries artwork |
