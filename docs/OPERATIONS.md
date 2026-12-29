# Dozync Backend & Web Portal — Local Setup & Operations Guide

## Architecture Overview

- **Web Portal & Backend**: `web/` — Next.js 15 App Router, React 19, strict TypeScript, Tailwind CSS v4, source-owned shadcn/ui + Radix primitives, Lucide React, Sonner, next-themes, tRPC v11 + TanStack Query v5, React Hook Form + Zod, TanStack Table v8, Recharts, Auth.js v5, Drizzle ORM + PostgreSQL.
- **Mobile Opt-In Sync Client**: `patient/android/.../data/sync/` — isolated SQLite durable outbox (`noBackupFilesDir/dozync-sync/sync_outbox.db`), excluded SharedPreferences (`dozync_sync_prefs.xml`), `HttpSyncTransport` talking to versioned `/api/v1/*`, zero changes to `DosezyDatabase` v23 schema.
- **Shared Docs**:
  - [PARITY_MATRIX.md](./PARITY_MATRIX.md) — Android-to-Web screen, entity, token, and capability boundaries
  - [SYNC_PROTOCOL.md](./SYNC_PROTOCOL.md) — v1 delta sync, idempotency, conflict resolution, tombstones, timezone, and privacy contract

---

## 1. Environment Variables (Validated via `web/src/env.ts`)

Copy `web/.env.example` to `web/.env` (development) and `web/.env.test` (automated tests). Never commit `.env` or `.env.test`.

| Variable | Required | Description |
| :--- | :--- | :--- |
| `NODE_ENV` | Yes | `development` \| `test` \| `production` |
| `DOZYNC_DB_ENV` | Yes | Explicit guard tag: `dev` \| `test` \| `prod`. Dev/test scripts refuse to execute when set to `prod`. |
| `DATABASE_URL` | Yes | PostgreSQL connection URL for active runtime (`dozync_dev` locally). |
| `TEST_DATABASE_URL` | Test only | Separate PostgreSQL URL whose DB name **must** contain `test` (`dozync_test`). |
| `AUTH_SECRET` | Yes | Minimum 32-character cryptographically random secret for Auth.js v5 JWT sessions. |
| `AUTH_URL` | Yes | Canonical URL of the portal (e.g. `http://127.0.0.1:3000` locally, `https://portal.example.com` in prod). |
| `AUTH_TRUST_HOST` | Self-host | Set `true` behind reverse proxies (Nginx/Caddy/Traefik) or localhost. |
| `NEXT_PUBLIC_APP_NAME` | Optional | Public brand label (`Dozync`). |
| `NEXT_PUBLIC_SYNC_PROTOCOL_VERSION` | Optional | Displayed sync protocol version (`1`). |

---

## 2. Database Provisioning (Separate Dev, Test & Prod)

### Option A: Optional Docker Compose (Fast Local Isolation)

```powershell
# From the worktree root:
docker compose up -d --wait
```

Starts two isolated localhost-only PostgreSQL instances:
- **Dev**: `127.0.0.1:5438` (`dozync_dev` / `dozync_dev_user`)
- **Test** (tmpfs, production-like clean schema): `127.0.0.1:5439` (`dozync_test` / `dozync_test_user`)

### Option B: Native Local PostgreSQL (No Docker Required)

```sql
-- Create separate dev and test roles & databases with least privilege:
CREATE ROLE dozync_dev_user WITH LOGIN PASSWORD 'replace_dev_password';
CREATE DATABASE dozync_dev OWNER dozync_dev_user;

CREATE ROLE dozync_test_user WITH LOGIN PASSWORD 'replace_test_password';
CREATE DATABASE dozync_test OWNER dozync_test_user;
```

Update `web/.env` and `web/.env.test` to point to your native PostgreSQL port (`5432`).

### Production Safety Safeguards

`web/src/env.ts` (`assertNotProductionDatabase`) hard-blocks `db:seed`, `db:migrate` (default dev mode), and Vitest from running if:
- `DOZYNC_DB_ENV=prod`
- `NODE_ENV=production` during tests
- The target database name matches `prod` / `production`
- A test runner points at a database whose name does not contain `test`

To intentionally apply versioned SQL migrations to a production database (after taking a backup):

```bash
DOZYNC_DB_ENV=prod DOZYNC_ALLOW_PROD_MIGRATE=true DATABASE_URL="postgresql://..." pnpm db:migrate:prod
```

---

## 3. Running Locally

```powershell
cd web
pnpm install
pnpm db:migrate          # Applies versioned SQL migrations in web/drizzle/ to dozync_dev
pnpm db:migrate:test     # Applies versioned SQL migrations to dozync_test
pnpm db:seed             # Seeds SYNTHETIC fixtures only (alex.synthetic@dozync.local / DozyncDemo2026!)
pnpm dev                 # Starts Next.js portal at http://127.0.0.1:3000
```

### Production Build & Start

```powershell
cd web
pnpm build
pnpm start
```

---

## 4. Backup & Recovery (PostgreSQL)

### Logical Backup (`pg_dump`)

```bash
pg_dump --format=custom --no-owner --no-privileges \
  --dbname="$DATABASE_URL" \
  --file="dozync-backup-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

### Point-in-Time / Logical Restore (`pg_restore`)

```bash
createdb -O dozync_prod_user dozync_restored
pg_restore --no-owner --no-privileges --dbname="dozync_restored" dozync-backup-YYYYMMDDTHHMMSSZ.dump
```

- Always test restores against a staging/test database before cutover.
- Schedule encrypted automated daily backups (managed Postgres snapshots or encrypted `pg_dump` to off-host object storage).
- Never store unencrypted health backups in public buckets or git repositories.

---

## 5. Self-Hosted & Managed Operation Checklist

1. Terminate TLS (HTTPS) via reverse proxy (Caddy/Nginx/Cloudflare/managed platform) before exposing `/api/v1/*` to Android devices.
2. Rotate `AUTH_SECRET` securely and store credentials in a secret manager — never in git.
3. Use a dedicated least-privilege PostgreSQL role for the runtime app and a separate migration role if desired.
4. Monitor `GET /api/v1/health` (returns HTTP `200` with DB probe and `X-Dozync-Sync-Protocol: 1`, or `503` if Postgres is unreachable).
5. Note on Privacy: Server logs emit only non-sensitive sync counts and status codes (`logSyncMetadata`) — medication names, dosages, notes, allergies, contacts, passwords, and tokens are never logged.

## 6. Native PostgreSQL on Windows (Production)

The separate dozync-postgres18 and dozync-prod Windows services start
automatically under dedicated virtual accounts. PostgreSQL listens on
127.0.0.1:5540 with SCRAM; the app waits for an authenticated query, then
serves on 127.0.0.1:3050 behind the existing HTTPS proxy. The public,
database-backed health check recovered before Windows sign-in after
the December 29, 2026 reboot.

The [Windows migration scripts](../deploy/windows/) record the one-time
Docker-to-native cutover. Do not rerun them on the healthy native deployment.
Review service names, ports, paths, public URL, and expected schema before
adapting to another host. Use an administrator-approved PowerShell session,
a protected staging path outside the checkout, and a stopped, loopback-only
PostgreSQL 18 cluster initialized with SCRAM and role dozync_native_admin.
The staging directory holds the cluster in data and the administrator
password in db-admin. Pass the candidate dump as ArchivePath to provisioning.
Keep all staging data, passwords, status files, config and dumps out of Git.

The cutover script expects the original Docker-backed service configuration.
It fences source writes, takes and validates a fresh backup, switches the
runtime, and checks authenticated HTTPS after restart. Keep rollback files
protected. Once native writes resume, reconcile them before any rollback
to Docker. Use native PostgreSQL tools for ongoing backups.


## Account onboarding release and rollback

The backend artifact is the `web/` Next.js build. The mobile contract requires the authenticated
`POST /api/v1/auth/login` response to contain the account's active `profiles` metadata array.
The new registration flow also accepts Android's stable `deviceId` and honors
`createInitialProfile: false` for web registration. These are application changes. This release
has no new PostgreSQL migrations or data backfills.

1. Build the exact candidate with the locked dependencies and the production build command.
   Verify the candidate first with a disposable PostgreSQL instance and synthetic accounts.
2. Keep the currently deployed artifact, service command, environment, and proxy settings
   available for rollback. Stage the candidate separately. Keep the native PostgreSQL service,
   runtime role, loopback port, and HTTPS proxy unchanged.
3. After approval, switch the `dozync-prod` service to the staged artifact and restart the
   application service. Keep the existing database and proxy connection settings.
4. Check public HTTPS health. With a fresh synthetic account, verify that Android registration,
   profile discovery, profile consent, and a sync round trip work. Release the Android update
   after the server contract is verified.
5. On a regression, restore the previous application artifact and service configuration, restart
   the application service, and verify HTTPS health. Keep PostgreSQL data in place. Account and
   patient records created by the candidate use the existing schema.
