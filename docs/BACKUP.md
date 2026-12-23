# Database Backup & Restore Guide (Windows / Docker)

This guide covers creating, verifying, and manually restoring PostgreSQL backups for the IMAC Operations System running in the `imac-postgres` Docker container.

> [!CAUTION]
> **Never automate a restore over the live `imac` database.** `scripts/restore-test.ps1` only targets the throwaway database `imac_restore_test` and drops it afterward. Disaster recovery over `imac` must be performed manually by an operator following the procedure below.

> [!IMPORTANT]
> **Attachment files must be backed up together with the database:** `scripts/backup-db.ps1` (`npm run backup:db`) only dumps PostgreSQL; the local `uploads/` directory (or Docker `uploads` volume) must also be backed up alongside every database backup so `Attachment` metadata rows remain consistent with their stored files.

---

## 1. Creating a Backup (`backup:db`)

Run from the repository root:

```powershell
npm run backup:db
```

Or directly:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/backup-db.ps1
```

### What it does
1. Verifies that the `imac-postgres` container is running.
2. Runs `pg_dump -Fc` **inside** `imac-postgres` against the `imac` database (never using PowerShell `>` redirection, which corrupts binary dumps).
3. Copies the custom-format dump out via `docker cp` to `./backups/imac-YYYYMMDD-HHmmss.dump`.
4. Verifies the file is non-empty and passes `pg_restore --list`.
5. Retains the newest **14** dumps in `./backups/` and deletes older ones.

### What a good result looks like

```text
Creating custom-format dump of database 'imac' inside 'imac-postgres'...
Copying dump to C:\...\IMAC-SYSTEM\backups\imac-20261201-130000.dump...
Verifying archive integrity with pg_restore --list...
Backup succeeded: C:\...\IMAC-SYSTEM\backups\imac-20261201-130000.dump (123456 bytes)
```

---

## 2. Verifying a Backup (`backup:restore-test`)

Run from the repository root after creating at least one backup:

```powershell
npm run backup:restore-test
```

Or directly:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/restore-test.ps1
```

### What it does
1. Selects the newest `imac-*.dump` in `./backups/`.
2. Creates a throwaway database named **`imac_restore_test`** (refuses to run against any other target name, and never touches `imac` or `imac_demo`).
3. Restores the dump into `imac_restore_test` with `pg_restore --no-owner --no-acl`.
4. Prints the public table count and sample row counts (`User`, `Project`, `Task`, `WorkLogDay`, `AuditLog`).
5. Drops `imac_restore_test` in a `finally` block.

### What a good result looks like

```text
Testing restore of newest dump: imac-20261201-130000.dump -> imac_restore_test
...
=== Restore Verification Summary (imac_restore_test) ===
Public tables: 20
  User: 2
  Project: 0
  Task: 0
  WorkLogDay: 0
  AuditLog: 4
=====================================================
Dropping throwaway database 'imac_restore_test'...
```

---

## 3. Manual Disaster Recovery (Restoring Over `imac`)

> [!WARNING]
> **DESTRUCTIVE OPERATION.** Restoring over `imac` permanently overwrites all current data in the live database with the contents of the chosen dump file.
> 1. **Stop the API server** (`npm run dev` / Node process) before restoring so no active connections or writes occur.
> 2. **Take a safety backup** of the current `imac` state (if the database is still accessible) before overwriting it.
> 3. **Confirm the exact dump filename** you intend to restore.

### Step-by-step manual procedure

1. Stop all running `apps/api` processes (`Ctrl+C` in the dev terminal).
2. Copy the chosen dump into the container:
   ```powershell
   docker cp .\backups\imac-YYYYMMDD-HHmmss.dump imac-postgres:/tmp/manual_restore.dump
   ```
3. Terminate active connections to `imac`, drop and recreate `imac`:
   ```powershell
   docker exec imac-postgres psql -U postgres -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'imac' AND pid <> pg_backend_pid();"
   docker exec imac-postgres psql -U postgres -d postgres -c "DROP DATABASE imac;"
   docker exec imac-postgres psql -U postgres -d postgres -c "CREATE DATABASE imac;"
   ```
4. Restore the dump into `imac`:
   ```powershell
   docker exec imac-postgres pg_restore -U postgres -d imac --no-owner --no-acl /tmp/manual_restore.dump
   ```
5. Remove the temporary dump file inside the container:
   ```powershell
   docker exec imac-postgres rm -f /tmp/manual_restore.dump
   ```
6. Verify the restored tables and row counts:
   ```powershell
   docker exec imac-postgres psql -U postgres -d imac -c "SELECT count(*) FROM \"User\";"
   ```
7. **Restore the `uploads` volume/directory** (attachments and employee photos in `photos/`):
   - **If using the Docker `uploads` volume** (from `uploads-YYYYMMDD-HHmmss.tar.gz`):
     ```powershell
     docker run --rm -v imac-system_uploads:/data -v ${PWD}\backups:/backup alpine sh -c "rm -rf /data/* && tar xzf /backup/uploads-YYYYMMDD-HHmmss.tar.gz -C /data"
     ```
     *(Replace `imac-system_uploads` with `uploads` if your Docker volume is named `uploads`.)*
   - **If using the local `./uploads` directory** (from `uploads-YYYYMMDD-HHmmss.zip`):
     ```powershell
     Expand-Archive -Path .\backups\uploads-YYYYMMDD-HHmmss.zip -DestinationPath .\uploads -Force
     ```
8. Restart the application (`npm run dev` or `docker compose up -d`).
