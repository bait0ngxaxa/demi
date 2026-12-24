# DEMI

DEMI is a Thai-language web application for NCD (diabetes) care. Hospitals, village health volunteers (อสม.), patients and the caregivers they choose work on the same care Program, mostly from a phone and LINE. What the product does is in [PRODUCT.md](PRODUCT.md); how the system works is in [docs/CONTEXT.md](docs/CONTEXT.md).

It is one production-ready codebase, and the deployment environment never changes business authorization. See the [Production-Ready MVP Delivery Standard](PRODUCT.md#production-ready-mvp-delivery-standard) and [ADR-0010](docs/adr/0010-production-ready-mvp-and-deployment-neutral-runtime.md).

## Prerequisites

- Node.js 24 and npm. `.node-version` holds the version that CI uses; the VPS runbook installs the same major.
- A Supabase **development** project for the database, Auth and file storage.
- Docker, either native or inside WSL, for the disposable PostgreSQL 17 of the integration tests.

## Setup

1. Install the dependencies with `npm ci`.
2. Copy `.env.example` to `.env` and fill it in. `DATABASE_URL`, `DIRECT_URL` and the Supabase variables must belong to the same Supabase development project. Each secret needs its own random value. `SUPABASE_SERVICE_ROLE_KEY` must only be used in the trusted server environment and must never be exposed to the browser. **Never use production credentials for local development.** `npm run env:check` reports missing or invalid variables without printing values.
3. Generate the client and apply the migrations:

   ```bash
   npm run prisma:generate
   npm run prisma:migrate:dev
   ```

4. Create the first administrator (next section).
5. Run `npm run dev` and open <http://localhost:3000>. A signed-in user goes to `/app`; everyone else goes to `/login`.

There is no Hospital seed ([ADR-0017](docs/adr/0017-retire-hospital-master.md)): a Platform ADMIN registers Hospitals and their network role at `/app/admin/hospitals`.

### First administrator

Fresh DEMI environment ที่ยังไม่มี Platform `ADMIN` ต้องสร้างผู้ดูแลระบบคนแรกผ่าน trusted server/developer environment เท่านั้น:

```bash
npm run admin:bootstrap -- --accept-legal
```

คำสั่งนี้เป็น interactive CLI ภาษาไทย รับ Thai National ID/ตัวระบุ Admin ที่ตั้งเอง, ชื่อ และ user-owned password โดยไม่รับข้อมูลตัวตนหรือ password ผ่าน command-line arguments และไม่ echo password บน terminal เมื่อ terminal รองรับ โครงการไม่มี public “Create Admin”, admin signup page, anonymous Server Action หรือ HTTP endpoint สำหรับ bootstrap

- `--accept-legal` จำเป็น (ADR-0028): ผู้ดำเนินการยอมรับข้อกำหนดและเงื่อนไขการใช้บริการ และรับทราบนโยบายการคุ้มครองข้อมูลส่วนบุคคลฉบับปัจจุบันที่ CLI แสดงก่อนเริ่ม และระบบบันทึก `LegalAcceptance` source `ADMIN_BOOTSTRAP` ใน transaction เดียวกับสิทธิ์ ADMIN; ไม่ระบุ flag = ไม่ทำอะไรเลย
- bootstrap จะหยุดด้วย conflict ทันทีเมื่อมี `UserRole.ADMIN` อยู่แล้ว ไม่ว่าสถานะ User จะเป็น `ACTIVE`, `SUSPENDED`, `PROVISIONED` หรือ `INVITED`
- `DATABASE_URL`, `DIRECT_URL` และ Supabase credentials เป็นตัวกำหนด environment target ปัจจุบันเหมือนคำสั่งอื่น ผู้ปฏิบัติงานต้องตรวจ credentials ก่อนรัน และห้ามใช้ production credentials ใน local development

If the last ADMIN is locked out, follow [ADMIN_RECOVERY](docs/operations/ADMIN_RECOVERY.md) (`npm run admin:recover`).

## Scripts

| Script | Purpose |
| --- | --- |
| `dev`, `build`, `start` | Next.js development server, production build, production server |
| `lint`, `lint:find-many` | ESLint plus the guard against unbounded `findMany`; the guard alone |
| `typecheck` | TypeScript without output |
| `env:check` | Check an environment with the runtime schemas |
| `prisma:generate`, `prisma:migrate:dev`, `prisma:migrate:deploy` | Prisma client and migrations on the database that `.env` or the shell names |
| `prisma:migrations:check` | Check the names and order of new migrations |
| `admin:bootstrap`, `admin:recover` | First ADMIN; break-glass recovery |
| `identity:hash:rotate` | Add a new outer key to the identity hashes, with the application stopped ([DEPLOY_VPS](docs/operations/DEPLOY_VPS.md) §5) |
| `account:password-change:reconcile`, `account:sessions:cleanup` | Operator maintenance ([recovery](docs/operations/ADMIN_RECOVERY.md), [sessions](docs/operations/ACCOUNT_SESSION_MAINTENANCE.md)) |
| `line:rich-menu:assets`, `line:rich-menu:previews`, `line:rich-menu:uris`, `line:rich-menu:reconcile`, `line:flex:validate` | LINE menus and cards ([LINE_PRODUCTION_SETUP](docs/operations/LINE_PRODUCTION_SETUP.md)); `reconcile` changes the live provider |
| `artwork:contact-sheet`, `artwork:compact-contact-sheet`, `qr:logo` | Artwork outputs ([visual identity](docs/design/visual-identity.md)) |
| `tutorial:compose`, `tutorial:generate` | User manual ([generation](docs/engineering/TUTORIAL_VIDEO_GENERATION.md)) |

## Tests

```bash
npm run lint
npm run typecheck
npm test
```

Database tests run against a disposable PostgreSQL container that is bound only to `127.0.0.1:55432`:

```bash
npm run test:db:up
npm run test:integration:focused -- tests/integration/<name>.integration.test.ts
npm run test:db:down
```

`npm run test:integration` runs the whole suite, which CI also runs. `test:db:status`, `test:db:logs` and `test:db:reset` inspect or recreate the container. `test:mobile:layout` runs the [mobile layout audit](docs/engineering/MOBILE_LAYOUT_AUDIT.md), and `test:benchmark`, `test:workspace-liff:*`, `prisma:migrate:test` and `test:db:migrate:*` run the specialized checks.

### Disposable database guard

The container uses temporary storage, fixed test-only credentials and a localhost-only published port. Its committed local-only configuration is in `.env.integration`; never put Supabase or production credentials in that file.

Destructive integration tests accept only the dedicated target in `.env.integration`: `demi_test` on `127.0.0.1:55432`, with `NODE_ENV=test` and all three connection variables (`DATABASE_URL`, `DIRECT_URL`, `DEMI_TEST_DATABASE_URL`) matching that file exactly. Arbitrary local databases and connection URL/schema overrides are refused.

Compose provisions a database comment identifying this instance as disposable using `scripts/integration-database-init.sql`. The runner checks that server-side identity, database, user, and schema before applying migrations. Vitest `globalSetup` checks them again before any test modules load, then resets data once per test run while preserving migrations and restoring worker singleton state. Test files run sequentially and own their fixture cleanup; there is no full-database reset before each file. The reset code never provisions its own safety marker.

If an existing container predates this guard, recreate only the disposable integration container with `npm run test:db:reset` before testing. Do not add the marker to a development, shared, forwarded, or production database to bypass the guard.

## Migrations

Use `npm run prisma:migrate:dev -- --name <migration_name>` when creating a new migration after a confirmed schema change. Prisma applies migrations in folder-name order, and many committed folders have timestamps in the future. A new folder must be `<YYYYMMDDHHMMSS>_<lower_snake_case>` and sort after the latest committed migration. If the generated timestamp is not later, rename only the new, unapplied folder to a later unique timestamp before applying it. Never rename or delete a committed migration.

`npm run prisma:migrations:check [-- <baseRef>]` (default base `main`) enforces this. Production uses `npm run prisma:migrate:deploy` with the credentials of the deployment environment.

## Structure

```text
app/                Routes: public pages, /app (signed-in shell), /line, /api
src/modules/        Business modules: domain, schemas, policies, services, transport
src/components/     Shared UI and the application shell
src/lib/            Environment, database, Supabase and other adapters
src/shared/         Errors, time, HTTP helpers
prisma/             Schema and migrations
scripts/            Operator commands, generators and checks
tests/integration/  PostgreSQL integration tests
deploy/             nginx, PM2 and systemd files for the VPS
docs/               Documentation
```

The boundary is `Client → Server Action / HTTP API → Application Service → Policy → Prisma → PostgreSQL`. The module map is in [CONTEXT.md](docs/CONTEXT.md#module-map).

## Deployment

- [DEPLOY_VPS](docs/operations/DEPLOY_VPS.md), [SUPABASE_PRODUCTION](docs/operations/SUPABASE_PRODUCTION.md) and [LINE_PRODUCTION_SETUP](docs/operations/LINE_PRODUCTION_SETUP.md): production setup
- [RELEASE_GATE](docs/operations/RELEASE_GATE.md): what must be proven before opening
- `/api/health` is readiness (200 or 503) and `/api/health/live` is liveness. Neither exposes versions, credentials or error detail.

## Documentation map

| Document | Read it for |
| --- | --- |
| [AGENTS.md](AGENTS.md) | Engineering contract, order of sources, delivery rules |
| [docs/CONTEXT.md](docs/CONTEXT.md) | Vocabulary, invariants, module map, flows, operations |
| [docs/HANDOFF.md](docs/HANDOFF.md) | Open items and what waits on others |
| [PRODUCT.md](PRODUCT.md) | Users, purpose, capabilities |
| [DESIGN.md](DESIGN.md) | Visual system and components |
| [Architecture baseline](docs/architecture/DEMI_ARCHITECTURE_BASELINE.md) and [ADR index](docs/adr/README.md) | Principles and decisions |
| [Requirements](docs/requirements/REMAINING_GAPS.md) | Open requirements, with links to the registers |
| `docs/operations/`, `docs/engineering/` | Runbooks; CI, tests and audits |
| [Legal drafts](docs/legal/README.md) | Data inventory and draft texts |
| [User manual](docs/user-manual/README.md) | Manuals by role, in Thai |
