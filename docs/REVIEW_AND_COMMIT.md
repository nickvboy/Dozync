# Review, Testing & Commit Guide

This work was implemented inside an isolated git worktree on branch `feat/dozync-backend-web-portal` based on `dozync` (`37818e7`), leaving the original Android checkout (`C:\Users\nickv\Documents\code_projects\Dozync`) untouched. No commits were pushed and nothing was deployed.

---

## 1. How to Review Changes

```powershell
# Inspect worktree list and verify original checkout is untouched
git -C C:\Users\nickv\Documents\code_projects\Dozync status
git -C C:\Users\nickv\Documents\code_projects\Dozync-web-portal status

# Review Android diff specifically
git -C C:\Users\nickv\Documents\code_projects\Dozync-web-portal diff patient/android/

# Review docs & parity matrix
# - docs/PARITY_MATRIX.md
# - docs/SYNC_PROTOCOL.md
# - docs/OPERATIONS.md
```

---

## 2. How to Run All Verification Suites

### A. Web Portal & Backend (Typecheck, Lint, Unit/UI/PostgreSQL Integration, Build)

```powershell
# Ensure dev & test Postgres containers are up (or point .env/.env.test to native Postgres)
docker compose -f C:\Users\nickv\Documents\code_projects\Dozync-web-portal\docker-compose.yml up -d --wait

cd C:\Users\nickv\Documents\code_projects\Dozync-web-portal\web
pnpm db:migrate:test
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

### B. Playwright Live Browser + Sync API E2E

```powershell
# In terminal 1: start production build on port 3002 pointed at dozync_test
cd C:\Users\nickv\Documents\code_projects\Dozync-web-portal\web
$env:DATABASE_URL="postgresql://dozync_test_user:dozync_test_local_password@127.0.0.1:5439/dozync_test"
$env:DOZYNC_DB_ENV="test"
$env:AUTH_URL="http://127.0.0.1:3002"
$env:AUTH_SECRET="dozync-local-test-secret-for-automated-tests-only-1234567890abcdef"
pnpm exec next start --port 3002 --hostname 127.0.0.1

# In terminal 2: run Playwright E2E
cd C:\Users\nickv\Documents\code_projects\Dozync-web-portal\web
pnpm test:e2e
```

### C. Android Opt-In Sync & Regression Unit Tests

```powershell
cd C:\Users\nickv\Documents\code_projects\Dozync-web-portal\patient\android
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
.\gradlew.bat testPlayDebugUnitTest --tests "com.example.dosezy.data.sync.*" --tests "com.example.dosezy.MedicineRepositoryAlarmLifecycleTest" --tests "com.example.dosezy.data.CrossVersionMigrationMatrixTest" --tests "com.example.dosezy.notifications.location.LocationSnoozesTest" --tests "com.example.dosezy.notifications.sms.SmsNotificationManagerTest"
```

---

## 3. Suggested Commit Breakdown (When Ready)

All changes are intentionally left uncommitted in `C:\Users\nickv\Documents\code_projects\Dozync-web-portal` so you can inspect them first. Suggested atomic commits:

1. `docs: add Dozync Android-to-Web parity matrix, v1 sync protocol, and operations docs`
   - `docs/PARITY_MATRIX.md`, `docs/SYNC_PROTOCOL.md`, `docs/OPERATIONS.md`, `docs/REVIEW_AND_COMMIT.md`
2. `feat(web): scaffold Dozync T3 Next.js portal, Drizzle PostgreSQL schema, Auth.js, and v1 sync API`
   - `docker-compose.yml`, `.gitignore`, `.github/workflows/web-ci.yml`, `web/`
3. `feat(android): add opt-in Dozync sync client, durable outbox, automatic reconnect sync, and CloudSetupScreen integration`
   - `patient/android/app/src/main/AndroidManifest.xml`
   - `patient/android/app/src/main/java/com/example/dosezy/DosezyApplication.kt`
   - `patient/android/app/src/main/java/com/example/dosezy/notifications/SystemBootAlarmReceiver.kt`
   - `patient/android/app/src/main/java/com/example/dosezy/data/sync/`
   - `patient/android/app/src/main/java/com/example/dosezy/ui/subscreens/CloudSetupScreen.kt`
   - `patient/android/app/src/main/java/com/example/dosezy/data/repository/MedicineRepository.kt`
   - `patient/android/app/src/main/java/com/example/dosezy/data/repository/ScheduleRepository.kt`
   - `patient/android/app/src/main/res/xml/backup_rules.xml`
   - `patient/android/app/src/main/res/xml/data_extraction_rules.xml`
   - `patient/android/app/src/test/java/com/example/dosezy/data/sync/`

Verify before committing that `.env` and `.env.test` remain untracked/ignored (`git status`).
