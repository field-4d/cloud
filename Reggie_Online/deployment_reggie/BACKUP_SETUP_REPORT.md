# Reggie backup setup verification ? 2026-11-21

| Item | Status | Verified result |
|---|---|---|
| Backup bucket | PASS | `gs://field4d-frontend-site-reggie-backup`; project `iucc-f4d` / `1000435921680`; US-CENTRAL1 / STANDARD; uniform access, enforced public-access prevention, no public IAM grants; anonymous object GET returned 403 |
| Earlier-name bucket | PASS | `gs://reggie-frontend-site-backups` was created before the naming correction; private, object listing `[]`, empty and unused; not deleted |
| First deployed-release snapshot | PASS | Exactly two files; relative paths/count, sizes, MD5, CRC32C and serving metadata match the source; source generations/metagenerations remained unchanged during copying; verified manifest committed and read back |
| Restore rehearsal | PASS | Separate private `_restore-tests/` prefix; both files match snapshot/original metadata and checksums; downloaded backup/restore bytes are identical; SHA-256 values below |
| Release workflow | PASS | Seven offline tests passed, including backup failure and manifest re-verification failure blocking all live writes; thirteen guide PowerShell blocks parsed successfully, not executed |

Live source resolved from `frontend-bucket-reggie`: `gs://field4d-frontend-site-reggie`.

Snapshot: `gs://field4d-frontend-site-reggie-backup/backup_2026-11-21_14-38-49_933991Z/`

Manifest: `gs://field4d-frontend-site-reggie-backup/_manifests/backup_2026-11-21_14-38-49_933991Z.json`

Nonproduction restore location: `gs://field4d-frontend-site-reggie-backup/_restore-tests/backup_2026-11-21_14-38-49_933991Z_2026-11-21_14-43-29_092569Z/`

## Object comparison

| Object | Bytes | Content-Type | Cache-Control metadata | MD5 (base64) | CRC32C (base64) | Comparison |
|---|---:|---|---|---|---|---|
| index.html | 2322 | text/html | no-store | ergbNmNajeEsPG821j8c4w== | 6hPWuQ== | PASS |
| logo.png | 9432 | image/png | unset (preserved) | I28bxtQ6f45YFgFHxjSrBg== | /4BXRQ== | PASS |

The logo's missing explicit Cache-Control was preserved as missing. The source website's default public HTTP cache header is not a stored metadata value and was not copied as an override.

Restore SHA-256:

```json
{
  "index.html": "223df5362230316d6adc1282610a9d7032ccca75e75f64cb7c667a090b3030e3",
  "logo.png": "a36031a7574fcb4677af71f1ed11b75b19566a701a6f2af4f507319f63451642"
}
```

## What was actually tested

- Executed a real, generation-pinned backup from the deployed bucket and re-read its manifest.
- Verified private bucket project/purpose/PAP/uniform access/IAM; anonymous snapshot access was denied (403).
- Executed a real cloud-to-cloud restore rehearsal away from production, verified metadata and checksums, and compared downloaded bytes.
- Read the earlier-name bucket's metadata and object listing: it exists and is empty/private.
- Read the existing Field4D backup bucket again: metageneration remains 1, with its original settings; no changes were made there.
- Checked current public Field4D HTTPS with certificate validation: HTTP 200, Field4D title. Checked Reggie's direct GCS entry point: HTTP 200 and same MD5 as the backed-up live release.
- Ran `python -B .\deployment_reggie\test_reggie_release.py`: seven offline tests passed. Cloud operations for publication/rollback were mocked.
- Parsed all thirteen PowerShell guide blocks using the PowerShell parser; no provisioning, build, publish, rollback or cutover example was executed.

## Reproduce nonproduction checks

From `C:\Users\nir\Documents\xps drive\PhD\8. Field 4D\27. Reggie_Online`:

```powershell
python -B .\deployment_reggie\test_reggie_release.py
python -B .\deployment_reggie\reggie_release.py verify --backup-id backup_2026-11-21_14-38-49_933991Z
# This creates a new private restore-test prefix, never a live copy:
python -B .\deployment_reggie\reggie_release.py restore-test --backup-id backup_2026-11-21_14-38-49_933991Z
```

## Limits and open items

The current site remains a two-file standalone placeholder. The future React source/build contract is documented, not delivered or built. Production publish and rollback were not executed; their ordering and failure gates were verified offline. The helper's publication command has no backup-bypass switch and preserves older live assets.

Gate 5/DNS cutover remains unexecuted. Gate 4 proved valid public Field4D TLS and Reggie Host-header routing with Field4D TLS, not public Reggie TLS. Neither live site, URL map, proxy, certificate, redirect, DNS nor the existing Field4D backup bucket was changed during this task.

The private empty earlier-name bucket and private restore-test evidence remain for inspection. Cleanup/deletion or a lifecycle retention policy requires a separate decision. No automatic release deletion, bucket deletion, retention lock or lifecycle expiry was introduced. Both backup buckets have default seven-day soft delete.

Files added: `DEPLOYMENT.md`, `reggie_release.py`, `test_reggie_release.py`, this report, and the JSON evidence in this snapshot's `backup-evidence` directory.
