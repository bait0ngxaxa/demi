# ADR-0037: Encrypted national ID for report export

- Status: Accepted (Product Owner requirement 2026-12-12; decisions NID-D1..NID-D8)
- Date: 2026-12-13
- Amends: Phase 5A (`PHASE_5A_PATIENT_PROVISIONING.md`) "Raw Thai National ID is not stored", [ADR-0025](./0025-network-report-export.md) (the network workbook carries national IDs).
- Does not change: identity matching (`Person.identityKeyHash`), login, self-registration, activation, any screen, API, read model, search or notification; export access, confirmation and limits.
- Decision register: [NID-D1..NID-D8](../requirements/WB_ALIGNMENT_DECISIONS.md#national-id-in-the-report-export-2026-12-12). Handoff: `NATIONAL_ID_EXPORT_HANDOFF.md`.

## Context

The customer template `docs/Dashboard App Demi.xlsx` has column D "ID" on both sheets (rows from 9). The Product Owner confirmed on 2026-12-12 that it is the Thai national ID, not the HN: the hospitals submit the workbook to their parent agency (ต้นสังกัด), which matches people across hospitals by national ID, while an HN is unique only inside one hospital.

DEMI kept only `Person.identityKeyHash`, an HMAC under `IDENTITY_HASH_SECRET` (Phase 5A: "Raw Thai National ID is not stored"), so the ID could not be exported; the writer put the HN in column D. A one-way hash cannot give the value back, so the ID must be stored in a recoverable form, and that form must be as narrow as the purpose.

PDPA and data-governance items (lawful basis, the agency's handling of the files) stay with the partner agency, which should be told that the export now carries national IDs. They do not block the build.

## Decision

### NID-D1 Purpose and scope

The only purpose is column D "ID" of the exported workbook: the hospital export, the ADMIN global export and the network export (ADR-0025). No screen, API response, read model, log, audit row, error, notification or search shows or uses the plaintext. Matching people keeps using `identityKeyHash` exactly as before. The on-screen reports keep showing the HN.

`src/modules/identity/services/national-id-access.test.ts` lists every source file that may name the table, the keyring or the decrypting functions; a new reader fails the test and must be reviewed against this ADR.

### NID-D2 Storage

Table `PersonNationalIdentity` (migration `20261215100000_person_national_identity`):

| Column | Type | Rule |
| --- | --- | --- |
| `personId` | UUID | primary key, FK → `Person` ON DELETE CASCADE; one row per Person |
| `ciphertext` | BYTEA | `octet_length = 13` (GCM keeps the length of the 13 digits) |
| `iv` | BYTEA | `octet_length = 12` |
| `authTag` | BYTEA | `octet_length = 16` |
| `keyVersion` | INT | `> 0` |
| `createdAt`, `updatedAt` | TIMESTAMPTZ(3) | |

It is a separate table, so no existing `Person` select can return it by accident. Row level security is enabled and the Supabase Data API roles have no privilege on it, as for every DEMI table read only by the server.

### NID-D3 Encryption

AES-256-GCM through `node:crypto`, a fresh random 96-bit IV per write, a 128-bit tag. The additional authenticated data is `demi:person-national-id:v1:${personId}`, so a ciphertext copied to another row does not decrypt. The plaintext is the normalized 13 digits: `thaiNationalIdFormatSchema` (trim, exactly 13 digits, category 1–8), the same value `hashIdentityReference` hashes. A value that is not in that format (the platform-admin bootstrap accepts any bounded login identifier; test fixtures use category 9) is never stored: `recordPersonNationalId` writes nothing for it.

`src/modules/identity/services/national-id-vault.ts` (server-only) is the only module that holds a key: `sealNationalId` / `openNationalId`, `recordPersonNationalId` (write) and `revealNationalIdsForExport` (read).

### NID-D4 Keys

- `DEMI_NATIONAL_ID_KEYS`: comma-separated `version:base64key`; each key exactly 32 bytes after decoding (canonical base64), versions are positive integers, unique, and hold different keys.
- `DEMI_NATIONAL_ID_KEY_CURRENT`: the version that encrypts new rows; it must be listed.
- No key may equal `IDENTITY_HASH_SECRET` or `DEMI_APP_SIGNING_SECRET` (as text or as the same 32 bytes).

> Amended 2026-12-24 by [ADR-0046](./0046-identity-hash-key-rotation.md): a national ID key must also differ from every key in `DEMI_IDENTITY_HASH_WRAP_KEYS`. The identity hash of NID-D5 can now get a new outer key; the comparison goes through all layers, so stored national IDs stay valid and are not re-encrypted.

`nationalIdKeyringEnvSchema` in `src/lib/env/server.ts` validates both; `getNationalIdKeyring()` (read only by the vault) fails closed without a valid keyring. Both variables are in the CORE group of `checkDeploymentEnvironment`, so `npm run env:check` and the readiness probe `/api/health` report them MISSING or INVALID by name, never by value, before the application serves traffic. Rows are decrypted with their own `keyVersion` and encrypted with the current one. Tests use a fixed test-only key (`vitest.setup.ts`).

Without a valid keyring, every path that adds a Person from a national ID and every report export fails with an infrastructure error; nothing is written or exported without the ID.

### NID-D5 Integrity on read

After decryption, `hashIdentityReference({ namespace: "thai-national-id", value })` must equal `Person.identityKeyHash` (`identityKeyHashesMatch`, constant time). On a mismatch, a decryption failure, an unknown key version or a malformed plaintext the cell is empty, and the server logs `national_id_vault.unavailable` with the `personId` and the reason only. A Person without a row gets an empty cell.

### NID-D6 Write paths

The row is written (`upsert`, create only: an existing row is kept because it was verified against the same hash) in the transaction that creates or matches the Person, and `recordPersonNationalId` refuses a value that does not hash to the Person's `identityKeyHash`.

| Path | Where |
| --- | --- |
| Patient roster import and every Patient provisioning row (new or matched Person) | `provisionPatientInTransaction` → `resolvePatientPerson` (`patient-provisioning-transaction.ts`) |
| Roster import of a Patient this Hospital already has (`ALREADY_EXISTS`) | `backfillExistingPatientNationalId` (`patient-roster-import-service.ts`): own serializable transaction, actor re-checked, only that Hospital's Patient; a failure leaves the row result unchanged |
| Workforce add, bulk workforce add, Hospital OWNER invitation, child facility owner, parent owner invitation (new or matched Person) | `resolveWorkforceGrantee` (`workforce-service.ts`) |
| Hospital onboarding applicant | `createApplicantIdentity` (`hospital-onboarding-service.ts`); removed with the Person if the onboarding is compensated |
| Caregiver account claim | `caregiver-account-claim-service.ts`, after the ID matched the invitation's recipient hash |
| Platform admin bootstrap | `createBootstrapIdentity`, only when the identifier is 13 digits |

Public and unauthenticated reads (self-registration lookup, activation preview, login) write nothing. There is no data migration: an existing Person gets a row the next time a Hospital imports or adds them, or after a demo reset.

### NID-D7 Export

`loadReportNationalIds` (`src/modules/reporting/services/report-national-id-service.ts`) runs after the export dataset is authorised and built: one query for the exported relationships' Persons and one for their rows, bounded by the export's Program limit; no per-row query. The map, keyed by `patientHospitalRelationshipId`, is passed to the workbook writer and never enters the dataset or any read model.

Column D of both template sheets (every row of a Program, continuation rows included) is the 13 digits as a string with number format `@`, so Excel keeps every digit; no dashes; empty when unavailable. The HN is no longer exported (the template has no HN column). The network export uses the same writer. **Amendment 2026-12-18:** each Program now has one row; continuation rows were removed by E3-D2 (`REPORT_SIX_ROUNDS_ONLY.md`).

Export audit metadata gains `includesIdentityNumber: true` and `identityNumberCount` (a number; named so because the audit schema refuses any metadata key matching `national.?id`, a guard this ADR keeps) on `hospital_reporting.export.prepared`, `global_reporting.export.prepared` and `hospital_reporting.network_export.prepared`. The network export confirmation reads "ไฟล์มีข้อมูลส่วนบุคคลของผู้ป่วยทุกหน่วยบริการที่เลือก รวมเลขบัตรประจำตัวประชาชน". Access, confirmation flow and limits are unchanged.

### NID-D8 Deletion and copies

Deleting a Person removes its row through the cascade; UM-1 record deletion (`user-record-deletion-service.ts`), which deletes rows itself, deletes it explicitly before the Person and classifies `Person.nationalIdentity` in its relation registry. Backups and Supabase dumps contain only ciphertext. Seed and fixture data use synthetic national IDs only.

## Threat model

| Event | Exposure |
| --- | --- |
| Database leak, backup or dump | Ciphertext, IVs and tags only; the keys are not in the database |
| Application server or environment compromise | Plaintext reachable: the attacker holds the keys and the database credentials (the same holds today for every other secret) |
| An exported workbook | The main residual risk: the file holds the IDs in clear. The hospitals handle the files under the partner agency's policy; DEMI audits each export with a count |
| A ciphertext moved to another Person | Fails the AAD; the cell is empty |
| A key or row tampered with | Fails the tag or the identity-hash check; the cell is empty |

## Rotation procedure

1. Generate a new key: `openssl rand -base64 32`.
2. Append it as a new version: `DEMI_NATIONAL_ID_KEYS=1:<old>,2:<new>`, and set `DEMI_NATIONAL_ID_KEY_CURRENT=2`.
3. Run `npm run env:check -- --strict /etc/demi/demi.env`, reload the application; new rows use version 2, old rows still decrypt with version 1.
4. Later, re-encrypt the version 1 rows with version 2 (a script, not part of this ADR), then remove version 1.

Never remove a version that still has rows: their IDs become unreadable (empty cells) until the people are re-imported. Back up every version in the team secret store; losing every key loses the stored IDs.

## What Phase 5A's "not stored" rule becomes

Phase 5A said the raw Thai national ID is not stored or sent to the provider. It now reads: the raw ID is never stored in clear, never sent to the authentication provider, and never used for lookup or shown; it is stored only encrypted in `PersonNationalIdentity` and decrypted only to write the exported report workbook (NID-D1). Login, lookup and matching still use only the keyed hash.

## Consequences

- Every deployment must set both variables before this release; `env:check` and `/api/health` fail until they do.
- Existing Persons have no row until their next import or workforce add, so column D is empty for them until then.
- The exported file is now more sensitive; the partner agency should be told.
- A future reader of the ID needs a new decision; the access test makes the change visible.
