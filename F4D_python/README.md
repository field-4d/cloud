# F4D Serial Ingest Service

This project reads messages from a serial-connected device, parses structured payloads, maintains device-aware NORMAL/LIVE Last_Package delivery to ApiSync over WebSocket, writes aggregated sensor values to DuckDB on a timed flush cycle, and uploads new rows to BigQuery (automatically after each successful flush, or on demand via CLI / `run_sync`).

Optionally, a Pi-attached **virtual freezer sensor** (MAX31855 thermocouple over SPI) can inject temperature packets into the same flash-buffer and WebSocket flow, with configurable email alerts when the freezer is too warm.

## What This App Does

- Opens serial port `/dev/ttyACM0` at `115200` baud (with optional auto-recovery if the port is held by `screen`; see `helpers/serial_helpers.py`).
- Continuously reads incoming lines.
- Parses three message types:
  - `PING` lines: extracts the LLA and sends a WebSocket `Ping` event.
  - antenna initialization logs: emits `antenna_log` and prints details.
  - JSON sensor payload blocks (`JSON_START`/`JSON_END`):
    - update the scientific in-memory flash buffer,
    - route `Last_Package` independently according to device state:
      - **NORMAL:** keep only the latest packet per LLA in a dedicated cache and send one multi-sensor batch at the synchronized 3-minute boundary,
      - **LIVE:** preserve the legacy behavior and queue every incoming sensor packet immediately,
    - and enter their original three-minute window for queued persistence to DuckDB.
- Syncs metadata from the Firestore-backed API into DuckDB `sensors_metadata`, including multiple active experiments when the payload contains more than one `Exp_Name`.
- Uploads DuckDB `sensors_data` and `packet_events` to BigQuery through the `f4d-bq-sync` HTTP service:
  - **Automatic:** after a successful timed flush, `services/flush_service.py` calls `DB.run_sync()` for all experiments marked active in `sensors_metadata`.
  - **Manual:** `python3 -m DB.f4d_bq_sync` or `run_sync(...)` in Python (single experiment or all active experiments).
- **Optional virtual freezer sensor** (`sensors/freezer_reader.py` + `services/virtual_sensor_service.py`):
  - Reads a local MAX31855 thermocouple on a configurable interval.
  - Builds a normal sensor packet keyed by a configured LLA/`ipv6` and injects it through `update_flash_memory` and `enqueue_last_package`.
  - Can send Pi-side HTML email alerts when temperature rises above a threshold (see `config/freezer_sensor.json`).

Entry point: `main.py` (wire in the virtual sensor thread when enabled; see [Virtual Freezer Sensor](#virtual-freezer-sensor)).

## System Scheme

```mermaid
flowchart TD
  A[Serial Device] -->|/dev/ttyACM0 @ 115200| B[serial_comm.SerialPort.read_lines]
  B --> C[parser.parse_serial_line]

  C -->|PING| D[sync.send_ping]
  C -->|antenna_log| E[Print antenna log]
  C -->|sensor_data| F[DB.update_flash_memory]

  F --> G[sync.enqueue_last_package]
  G --> H[ApiSync WebSocket /ws/ping]

  VF[sensors.freezer_reader] -->|optional| VS[services.virtual_sensor_service]
  VS --> F
  VS --> G

  I[services.start_flush_thread] --> J[3-minute boundary]
  J --> K[Seal due windows to disk]
  I --> N[Independent metadata refresh]
  N --> O[(DuckDB sensors_metadata)]
  K --> L[Writer commits up to three windows]
  L --> M[(DuckDB sensors_data)]
  L --> P[(DuckDB packet_events)]
  L -->|on successful write| Q[DB.run_sync active experiments]
  Q --> R[f4d-bq-sync HTTP endpoint]

  S[Manual: python -m DB.f4d_bq_sync] --> R
  R --> BQ1[(BigQuery \nF4D_sensors_data)]
  R --> BQ2[(BigQuery F4D_packet_events)]
```

## Project Scheme

```text
F4D/
├── config/
│   └── freezer_sensor.json
├── DB/
│   ├── __init__.py
│   ├── duckdb_client.py
│   ├── f4d_bq_sync.py
│   ├── firestore_client.py
│   ├── flash_memory.py
│   └── local.duckdb
├── helpers/
│   ├── __init__.py
│   ├── scheduler.py
│   └── serial_helpers.py
├── initializer/
│   ├── __init__.py
│   └── env_initializer.py
├── parser/
│   ├── __init__.py
│   └── json_parser.py
├── sensors/
│   ├── __init__.py
│   ├── freezer_reader.py
│   └── test_thermocouple.py
├── serial_comm/
│   ├── __init__.py
│   └── port.py
├── services/
│   ├── __init__.py
│   ├── device_service.py
│   ├── device_state.py
│   ├── flush_service.py
│   ├── last_package_cache.py
│   ├── metadata_service.py
│   └── virtual_sensor_service.py
├── sync/
│   ├── __init__.py
│   └── ApiSync_client.py
├── .env
├── main.py
├── README.md
└── requirements.txt

# Cloud (BigQuery) — written via f4d-bq-sync service, not local files:
#   F4D_sensors_data, F4D_packet_events
```

## Sensor Package Roadmap

This is the exact flow when a sensor package is received:

1. Serial receive:
`SerialPort.read_lines()` yields raw line(s) from `/dev/ttyACM0`.

2. Parse stage:
`parse_serial_line(raw)` classifies the message as `PING`, `antenna_log`, or `sensor_data`.

3. For `sensor_data` in `main.py` (or injected virtual-sensor packets):
- Remove parser-only field `type` (virtual packets are already plain dicts).
- Validate `ipv6` presence.
- Call `update_flash_memory(packet_for_buffer)`.

4. Flash buffer update (`DB/flash_memory.py`):
- Key = sensor `ipv6`.
- Store latest packet payload.
- Increment `packet_count` for the current interval.
- Update `last_packet_time`.
- Store packet event arrival timestamps in UTC ISO format with millisecond precision and trailing `Z`.

5. Last_Package routing (independent from the scientific flash buffer):
- `services.device_state.is_live()` determines the operational mode.
- **LIVE:** `enqueue_last_package(packet_for_buffer)` preserves the legacy immediate-per-packet WebSocket behavior.
- **NORMAL:** `update_last_package_cache(packet_for_buffer)` keeps only the latest merged packet for each LLA. Repeated packets in the same interval update that sensor's cached values rather than accumulating history.

6. Timed flush / device heartbeat:
`start_flush_thread()` starts a window clock, a FIFO writer and a device control worker.
- At each boundary, `send_device_heartbeat()` reports device health and receives the stream lease (`active`, `open_until`, `remaining_seconds`).
- `update_stream_state()` updates the Pi-local NORMAL/LIVE state.
- A LIVE lease also expires locally when `open_until` passes.
- In NORMAL, the Last_Package cache is popped and queued as one multi-sensor batch.
- On a `NORMAL -> LIVE` transition, the accumulated NORMAL cache is also popped and sent once before immediate LIVE behavior continues.

7. The control worker refreshes metadata independently. Each window keeps its captured metadata for enrichment.

8. The clock atomically publishes closed windows as JSON in the spool. The systemd unit sets `F4D_WINDOW_SPOOL=/var/lib/f4d-3min-windows`. The writer picks up to three pending windows in order and commits their measurements and packet events in one DuckDB transaction. Each row keeps its original window timestamp and deterministic ID. A failed write leaves the source available for retry. Packet count mismatches preserve the source as `.json.retained` for review.

9. After local commit, the writer runs incremental BigQuery sync for both tables. New packets continue entering their own windows during slow writes and uploads. Cloud updates can contain several original windows. Pending spool files survive a service restart. Packets still in the open in-memory window can be lost on shutdown.

10. Repeat:
New packets continue accumulating in a fresh interval buffer until the next boundary.

### Sequence View

```mermaid
sequenceDiagram
  participant S as Sensor
  participant VF as Freezer Reader
  participant P as Parser
  participant M as main.py
  participant F as Flash Buffer
  participant A as ApiSync
  participant T as Flush Thread
  participant D as DuckDB

  S->>P: JSON_START ... JSON_END
  P->>M: packet(type=sensor_data, ipv6, vars)
  M->>F: update_flash_memory(packet without type)
  M->>A: last_package(live snapshot)

  opt Virtual freezer sensor enabled
    VF->>M: read_packet() on interval
    M->>F: update_flash_memory(freezer packet)
    M->>A: last_package(freezer snapshot)
  end

  T->>T: wait to next 3-minute boundary
  T->>F: take_closed_windows()
  T->>D: save_interval(prepared rows from spool)
  Note over T,D: On OK: run_sync() -> BigQuery via f4d-bq-sync
```

## Project Structure

- `main.py`
  - Starts timed flush worker thread and the Last_Package sender thread.
  - Optionally starts the virtual freezer sensor thread (see [Virtual Freezer Sensor](#virtual-freezer-sensor)).
  - Opens the serial port via `open_serial_with_auto_recovery` (Linux: can detach `screen` holding `/dev/ttyACM0`).
  - Reads serial data continuously.
  - Routes parsed messages by type.
  - Sends PING messages immediately.
  - Routes Last_Package independently: immediate queueing in LIVE, latest-per-LLA caching in NORMAL.
  - Buffers every sensor packet in the scientific flash-memory path regardless of NORMAL/LIVE mode.

- `parser/json_parser.py`
  - Detects and parses:
    - `PING received from: ...`
    - antenna log sequence
    - JSON payload blocks

- `DB/flash_memory.py`
  - Thread-safe in-memory buffers keyed by interval and sensor IPv6.
  - Supports update, snapshot pop, and restore for fault-tolerant flush.
  - Stores packet arrival timestamps in UTC ISO `...Z` format before DB normalization.

- `services/device_service.py`
  - Collects device health (local IP, boot time, uptime, disk capacity/free space, timezone).
  - Sends the device heartbeat to ApiSync and receives the current stream lease/state.

- `services/device_state.py`
  - Maintains Pi-local `NORMAL` / `LIVE` state.
  - Tracks `open_until` in UTC and returns to NORMAL automatically when the lease expires.

- `services/last_package_cache.py`
  - Thread-safe cache dedicated to NORMAL Last_Package delivery.
  - Keeps one latest merged packet per LLA and supports atomic snapshot/pop at the 3-minute boundary.
  - Is independent from the scientific flash buffer used for DuckDB/BigQuery.

- `services/flush_service.py`
  - Flush worker aligned to 3-minute clock boundaries.
  - Sends the device heartbeat and updates local NORMAL/LIVE state.
  - In NORMAL (and on NORMAL -> LIVE transition), pops and queues the Last_Package batch.
  - Refreshes metadata on the separate device control worker.
  - Moves buffered data into DuckDB `sensors_data` and `packet_events`.
  - On successful write, runs `run_sync()` for all active experiments (both tables) unless an exception is raised (errors are logged only).

- `helpers/scheduler.py`
  - Time-boundary and sleep utilities used by flush worker.
  - Computes next boundaries in local naive device time.

- `helpers/serial_helpers.py`
  - `open_serial_with_auto_recovery`: opens `pyserial` with a best-effort cleanup when the device is busy (`lsof` + kill `screen` on Linux).

- `DB/duckdb_client.py`
  - Manages DuckDB connection and table initialization.
  - Writes interval data into `sensors_data`.
  - Writes packet-level ordering rows into `packet_events`.
  - Normalizes incoming timestamps into local naive DuckDB `TIMESTAMP` values.
  - Applies Firestore metadata into `sensors_metadata` (payloads may update several experiments in one response; inactive rows deactivate by experiment name).

- `DB/firestore_client.py`
  - Pulls metadata from API endpoint.
  - Syncs metadata payload into DuckDB.

- `sync/ApiSync_client.py`
  - WebSocket client for:
    - `send_ping(lla)`
    - queued single-sensor `Last_Package` uploads used by LIVE mode
    - queued multi-sensor `Last_Package` batches used by NORMAL mode
  - Both modes use the same background sender and ApiSync `/ws/ping` contract.

- `initializer/env_initializer.py`
  - Creates/updates `.env` with `HOSTNAME`, `MAC_ADDRESS`, `API_SYNC_URL`, and `F4D_BQ_SYNC_URL`.

- `DB/f4d_bq_sync.py`
  - **`run_sync()`** is the supported entry point (also re-exported from `DB`).
  - Reads local DuckDB rows incrementally by experiment name, owner (`HOSTNAME`), and MAC address.
  - Queries the cloud service for last-uploaded timestamps and uploads only new rows.
  - **`exp_name=None`:** discovers distinct active experiment names from `sensors_metadata` and syncs each (aggregated result status may be `ok`, `no_active_experiments`, or `partial_error` if one experiment fails).
  - **`exp_name` set:** syncs that single experiment only.
  - CLI: `--table sensors_data|packet_events|both`; `--exp` optional (omit for active mode).
  - Optional `--limit`, `--batch-size`, `--owner`, `--mac`, `--sync-url`, `--dry-run`.

- `sensors/freezer_reader.py`
  - Loads `config/freezer_sensor.json` (default path on device: `/home/pi/F4D/config/freezer_sensor.json`).
  - When `enabled: true`, initializes a MAX31855 thermocouple reader over SPI.
  - `read_packet()` returns a dict compatible with the normal ingest path (`ipv6` = configured LLA, plus temperature variables).
  - Runnable standalone: `python3 -m sensors.freezer_reader`.

- `sensors/test_thermocouple.py`
  - Low-level hardware smoke test for MAX31855 wiring (prints thermocouple, board, and delta temperatures every 2 seconds).

- `services/virtual_sensor_service.py`
  - `start_virtual_freezer_sensor_thread(update_flash_memory_fn, enqueue_last_package_fn)` runs a daemon loop that reads the freezer sensor and injects packets into flash memory and the Last_Package queue.
  - Optional email alerts when temperature exceeds `alerts.alert_above_c`; re-arms when temperature falls to `alerts.reset_below_c` or lower.

- `config/freezer_sensor.json`
  - Feature toggle, LLA, sensor type, SPI chip-select pin, variable name mapping, read interval, and alert/email settings.

## Virtual Freezer Sensor

Use this when a Raspberry Pi hosts a local MAX31855 thermocouple amplifier and should report as a normal Field4D sensor.

### Hardware wiring (default config)

| MAX31855 | Raspberry Pi |
|---|---|
| VCC | Pin 1 (3.3V) |
| GND | Pin 6 (GND) |
| SCK | Pin 23 (GPIO11, SPI SCLK) |
| SO | Pin 21 (GPIO9, SPI MISO) |
| CS | Pin 22 (GPIO25, configurable via `pins.cs`) |

Enable SPI on the Pi (`raspi-config` → Interface Options → SPI) before testing.

### Configuration

Edit `config/freezer_sensor.json`:

| Key | Description |
|---|---|
| `enabled` | Set `true` to activate the virtual sensor |
| `lla` | Sensor identifier used as packet `ipv6` (must match an active metadata row) |
| `sensor_type` | Currently `max31855` |
| `read_interval_seconds` | Poll interval for the background thread (default `40`) |
| `pins.cs` | Board pin name for chip select (default `D25`) |
| `variables.*` | Maps logical fields to packet keys written to DuckDB |
| `alerts.enabled` | Send email when temperature is too warm |
| `alerts.email_endpoint` | HTTP POST endpoint for the email sender service |
| `alerts.recipients` | List of recipient email addresses |
| `alerts.alert_above_c` | Trigger alert when thermocouple temperature is at or above this value (°C). For a -80 °C lab freezer, use `-70` (warn when 10 °C too warm). |
| `alerts.reset_below_c` | Clear alert state when temperature falls to this value or lower. Must be **colder** (numerically lower) than `alert_above_c`; for example `-75` with `alert_above_c: -70`. |
| `alerts.max_emails_per_activation` | Cap emails per warm event |
| `alerts.email_interval_seconds` | Minimum spacing between alert emails |

Alert emails are sent directly from the Pi (not through ApiSync). Each activation sends at most `max_emails_per_activation` messages, spaced by `email_interval_seconds`, until the temperature recovers.

### Enable in `main.py`

After starting the flush and Last_Package threads, wire in the virtual sensor:

```python
from services.virtual_sensor_service import start_virtual_freezer_sensor_thread

start_virtual_freezer_sensor_thread(
    update_flash_memory_fn=update_flash_memory,
    enqueue_last_package_fn=enqueue_last_package,
)
```

When `enabled` is `false` in config, the thread exits immediately with `[FREEZER] Virtual freezer sensor disabled.`

### Standalone tests

Raw thermocouple wiring check:

```bash
python3 sensors/test_thermocouple.py
```

Config-driven packet builder:

```bash
python3 -m sensors.freezer_reader
```

## Device NORMAL / LIVE Last_Package Modes

`Last_Package` freshness is an operational path and is intentionally separate from the scientific DuckDB/BigQuery path.

### NORMAL (default)

- Every incoming sensor packet still updates the scientific flash buffer.
- A dedicated Last_Package cache stores only the latest packet for each LLA.
- At the synchronized 3-minute boundary, the Pi sends a device heartbeat and one multi-sensor Last_Package batch.
- After the cache snapshot is popped, the next interval begins with an empty Last_Package cache.
- This reduces ApiSync/WebSocket request volume while preserving the full scientific interval aggregation and packet-event history.

### LIVE (temporary lease)

- The ApiSync device stream lease sets `active=true` until `open_until`.
- Once the Pi observes LIVE through its heartbeat, each new sensor packet is queued immediately for Last_Package upload, matching the legacy behavior.
- When LIVE expires locally or the backend reports the stream inactive, new packets return to NORMAL caching.
- Opening or stopping LIVE does not stop the experiment, serial collection, DuckDB writes, or BigQuery synchronization.

### Transition behavior

- `NORMAL -> LIVE`: send/pop the accumulated NORMAL Last_Package cache once, then use immediate LIVE delivery for subsequent packets.
- `LIVE -> NORMAL`: subsequent packets enter the Last_Package cache; the scientific flash buffer continues independently throughout.

## Data Tables (DuckDB)

- `sensors_metadata`:
  - Experiment and sensor metadata synced from the Firestore-backed API.
  - Multiple rows may be active at once (distinct `Exp_Name` values with `Active_Exp = true`); BQ sync iterates those names when `exp_name` is not specified.

- `sensors_data`:
  - Time-series rows labelled with the original three-minute window end.
  - One row per `(sensor, variable, flush interval)` with `Package_Count_3min`.

- `packet_events`:
  - Packet-level interval event rows derived from flash-buffer arrival logs.
  - Includes per-sensor interval order and global order within the flush interval.

## Time Handling

- Flash-memory packet arrivals are captured in UTC ISO format with millisecond precision, for example `2026-03-20T12:34:56.789Z`.
- DuckDB storage normalizes timezone-aware timestamps into local machine time and stores them as naive `TIMESTAMP` values.
- Flush interval timestamps are trimmed to second precision before being written to `sensors_data` and `packet_events`.
- Packet event ordering is sorted by normalized packet arrival time, then by sensor `LLA`.

## DuckDB Debug & Inspection Queries

Example command to open the database safely while the service is running:

```bash
duckdb -readonly /home/pi/F4D/DB/local.duckdb
```

This prevents locking the database used by the `f4d-main.service`.

### 1. Show all active experiments

```sql
SELECT
  LLA,
  Owner,
  Mac_Address,
  Exp_Name,
  Exp_ID,
  Location,
  Active_Exp,
  Exp_Started_At
FROM sensors_metadata
WHERE Active_Exp = true
ORDER BY Exp_ID, LLA;
```

Purpose:
Shows all sensors currently participating in active experiments.

### 2. Experiment summary (one row per experiment)

```sql
SELECT
  Exp_Name,
  Exp_ID,
  COUNT(*) AS sensors_in_experiment,
  MIN(Exp_Started_At) AS started_at
FROM sensors_metadata
WHERE Active_Exp = true
GROUP BY Exp_Name, Exp_ID
ORDER BY Exp_ID;
```

Purpose:
Quick overview of running experiments and how many sensors are attached.

### 3. Inspect a specific experiment

```sql
SELECT
  LLA,
  Exp_Name,
  Exp_ID,
  Active_Exp,
  Exp_Started_At,
  Exp_Ended_At,
  Snapshot_At
FROM sensors_metadata
WHERE Exp_ID = <EXP_ID>
ORDER BY LLA;
```

Example:

```sql
WHERE Exp_ID = 8;
```

Purpose:
Shows full sensor state for a specific experiment.

### 4. **ALERT** Stop an experiment manually (testing only)

```sql
UPDATE sensors_metadata
SET
  Active_Exp = false,
  Exp_Ended_At = CURRENT_TIMESTAMP,
  Updated_At = CURRENT_TIMESTAMP
WHERE Exp_Name = '<EXP_NAME>'
  AND Active_Exp = true;
```

Purpose:
Used during development to stop an experiment locally. **ALERT:** this changes local database state.

### 5. Show full experiment history

```sql
SELECT
  Exp_Name,
  Exp_ID,
  Active_Exp,
  LLA,
  Exp_Started_At,
  Exp_Ended_At
FROM sensors_metadata
ORDER BY Exp_ID, LLA;
```

Purpose:
Shows both BOOT rows and experiment rows to understand the lifecycle.

### 6. Show inactive or replaced sensors

```sql
SELECT
  LLA,
  Owner,
  Mac_Address,
  Exp_Name,
  Exp_ID,
  Location,
  Active_Exp,
  Is_Active,
  Exp_Ended_At,
  Snapshot_At
FROM sensors_metadata
WHERE Active_Exp = false
ORDER BY Exp_ID, LLA;
```

Purpose:
Shows sensors that were removed, replaced, or ended so you can verify the full lifecycle.

### 7. Find the most recently modified metadata rows

```sql
SELECT
  LLA,
  Exp_Name,
  Exp_ID,
  Active_Exp,
  Location,
  Is_Active,
  Updated_At,
  Snapshot_At
FROM sensors_metadata
ORDER BY Updated_At DESC NULLS LAST, Snapshot_At DESC
LIMIT 20;
```

Purpose:
Helps inspect the latest metadata changes after a sync or replacement event.

### 8. Count sensors by experiment state

```sql
SELECT
  Exp_Name,
  Exp_ID,
  Active_Exp,
  COUNT(*) AS sensor_count
FROM sensors_metadata
GROUP BY Exp_Name, Exp_ID, Active_Exp
ORDER BY Exp_ID, Active_Exp DESC, Exp_Name;
```

Purpose:
Quick overview of how many sensor rows are active or inactive in each experiment.

### 9. Show BOOT rows only

```sql
SELECT
  LLA,
  Owner,
  Mac_Address,
  Exp_Name,
  Exp_ID,
  Active_Exp,
  Snapshot_At
FROM sensors_metadata
WHERE Exp_ID = 0
ORDER BY LLA;
```

Purpose:
Useful for checking the boot inventory and confirming that each sensor has a local base record.

## Requirements

From `requirements.txt`:

- `pyserial`
- `websockets`
- `duckdb`
- `google-cloud-firestore`
- `google-cloud-bigquery`
- `adafruit-blinka` (GPIO/SPI for Pi-attached sensors)
- `adafruit-circuitpython-max31855` (MAX31855 thermocouple reader)

Email alerts in `virtual_sensor_service.py` also use `requests` (already used by `initializer/env_initializer.py`).

## Setup

1. Create and activate a virtual environment.
2. Install dependencies.

```bash
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

3. Initialize environment values:

```bash
python3 -m initializer.env_initializer
```

4. Install the DuckDB CLI (optional; useful for inspecting `local.duckdb` from the shell). Preferred method:

```bash
curl https://install.duckdb.org | sh
```

   Add the CLI to your `PATH` (default install location for user `pi`; change `/home/pi` if needed):

```bash
echo 'export PATH=$PATH:/home/pi/.duckdb/cli/latest' >> ~/.bashrc
source ~/.bashrc
```

   Smoke test:

```bash
duckdb -readonly
```

5. Optional metadata sync:

```bash
python3 -m DB.firestore_client
```

## Running

```bash
python3 main.py
```

## Test and Validation Cheat Sheet

Use this section as a quick runbook to validate parser behavior, metadata sync, timed flush writes, and WebSocket flow.

### 0) Fast preflight

```bash
cd /home/pi/F4D
python3 --version
python3 -m pip install -r requirements.txt
python3 -m initializer.env_initializer
```

Check required environment keys:

```bash
grep -E '^(HOSTNAME|MAC_ADDRESS|API_SYNC_URL|F4D_BQ_SYNC_URL)=' /home/pi/F4D/.env
```

### 1) Freezer thermocouple smoke tests (optional hardware)

Enable SPI, then verify wiring with the low-level script:

```bash
python3 sensors/test_thermocouple.py
```

With `config/freezer_sensor.json` set to `"enabled": true`, verify packet shape:

```bash
python3 -m sensors.freezer_reader
```

Expected packet keys include `ipv6` (configured LLA), `thermocouple_temperature_c`, `thermocouple_board_temperature_c`, `thermocouple_delta_c`, and `freezer_reader_ok`.

### 2) Parser smoke tests (no serial device required)

```bash
python3 - <<'PY'
from parser import parse_serial_line

print(parse_serial_line('PING received from: fe80::abcd\n'))
print(parse_serial_line('JSON_START\n'))
print(parse_serial_line('{"ipv6":"fe80::1234","temp":24.5,"humidity":61}\n'))
print(parse_serial_line('JSON_END\n'))
print(parse_serial_line('PANID 0x1A2B\n'))
print(parse_serial_line('Random Quote: "hello"\n'))
print(parse_serial_line('Initialization Completed Successfully.\n'))
PY
```

Expected:
- First line returns a dict with `type = PING`.
- JSON block returns a dict with `type = sensor_data`.
- Antenna sequence returns a dict with `type = antenna_log` when completed.

### 3) Metadata sync validation

Run metadata sync directly:

```bash
python3 - <<'PY'
from DB.firestore_client import sync_sensor_metadata_to_duckdb
result = sync_sensor_metadata_to_duckdb()
print(result)
PY
```

Inspect DuckDB metadata rows:

```bash
python3 - <<'PY'
import duckdb
con = duckdb.connect('/home/pi/F4D/DB/local.duckdb')
print('metadata rows:', con.execute('select count(*) from sensors_metadata').fetchone()[0])
print(con.execute('''
    select LLA, Exp_ID, Exp_Name, Active_Exp
    from sensors_metadata
    order by Snapshot_At desc
    limit 10
''').fetchall())
PY
```

### 4) Live ingest + timed flush validation

Start the service and watch logs:

```bash
cd /home/pi/F4D
python3 main.py
```

What to look for in logs:
- `[WINDOW CLOCK] interval_seconds=180 ...`
- `[FLASH] Updated buffer for sensor: ...`
- In **NORMAL**: `[Last-Package Cache] Updated sensor: ...`
- In **LIVE**: `[Web-Socket] Queued sensor data for upload: ...` followed by `[Fire-Store] LastPackage for ... received=True`
- At boundary: `[WINDOW SEALED] end=...`
- Device state: `[DEVICE] Heartbeat OK ...` and `[DEVICE STATE] Mode remains NORMAL`, `NORMAL -> LIVE`, or `LIVE -> NORMAL`
- NORMAL batch: `[Last-Package Batch] Queued ... sensors for upload` followed by `[Fire-Store] LastPackage batch for ... sensors received=True`
- Metadata refresh: `[METADATA] Starting metadata refresh before interval write...`
- Write summary: `[WINDOW SAVED] ...` and `[LOCAL BATCH] ...`
- After a successful write: `[WINDOW BQ] end=... status=ok ...` or `[BQ SYNC ERROR] ...`
- With virtual freezer sensor enabled: `[FREEZER] Virtual freezer sensor started...`, periodic `[FREEZER] Packet injected: ...`, and `[FREEZER ALERT] ...` when alerts fire

### 5) Post-flush database checks

After at least one 3-minute boundary passes:

```bash
python3 - <<'PY'
import duckdb
con = duckdb.connect('/home/pi/F4D/DB/local.duckdb')

print('sensors_data rows:', con.execute('select count(*) from sensors_data').fetchone()[0])
print('packet_events rows:', con.execute('select count(*) from packet_events').fetchone()[0])

print('\nLatest sensors_data rows:')
for row in con.execute('''
    select Timestamp, LLA, Variable, Value, Package_Count_3min
    from sensors_data
    order by Timestamp desc
    limit 10
''').fetchall():
    print(row)

print('\nLatest packet_events rows:')
for row in con.execute('''
    select Interval_Timestamp, LLA, Packet_Order_In_LLA_Interval, Packet_Order_Global_Interval, Packet_Count_3min
    from packet_events
    order by Interval_Timestamp desc, Packet_Order_Global_Interval desc
    limit 10
''').fetchall():
    print(row)
PY
```

### 6) WebSocket/API quick checks

Validate ApiSync URL format in `.env` (must start with `http://` or `https://`):

```bash
grep '^API_SYNC_URL=' /home/pi/F4D/.env
```

If Last_Package sends are failing, monitor for:
- `[Web-Socket] Failed to send LastPackage: ...`
- `[Web-Socket] Queue full, dropping packet ...`

### 7) DuckDB to BigQuery sync (CLI and code)

**Active experiments (recommended default):** omit `--exp` so every distinct `Exp_Name` with `Active_Exp = true` in `sensors_metadata` is synced.

Dry-run both tables for all active experiments:

```bash
python3 -m DB.f4d_bq_sync --table both --dry-run
```

Upload both tables for all active experiments:

```bash
python3 -m DB.f4d_bq_sync --table both --batch-size 500
```

**Single experiment:** pass `--exp` to scope uploads to one experiment name (must match `Exp_Name` in DuckDB / cloud filter).

```bash
python3 -m DB.f4d_bq_sync --table sensors_data --exp "<EXP_NAME>" --dry-run
```

Optional overrides for testing:

```bash
python3 -m DB.f4d_bq_sync \
  --table packet_events \
  --exp "<EXP_NAME>" \
  --limit 100 \
  --owner "<HOSTNAME>" \
  --mac "<MAC_ADDRESS>" \
  --sync-url "https://your-bq-sync-service"
```

**From Python** (same behavior as the service after flush):

```python
from DB import run_sync

result = run_sync(table="both", exp_name=None, dry_run=False)
```

What the sync does:
- Reads `HOSTNAME`, `MAC_ADDRESS`, and `F4D_BQ_SYNC_URL` from `.env` by default (unless overridden).
- Asks the cloud service for the last uploaded timestamp per table (and experiment when applicable).
- Selects only newer local rows from DuckDB.
- Uploads to `F4D_sensors_data` and/or `F4D_packet_events`.
- CLI exit code `0` when status is `ok` or `no_active_experiments`; `1` when status is `partial_error` or on fatal errors.

### 8) Common validation outcomes

- Parser OK, no DB writes:
  - usually means no active metadata row for that sensor LLA.
- Metadata OK, no live upload:
  - check API reachability and `API_SYNC_URL` value.
- Window write retry after boundary:
  - indicates timed write failure; check DB file permissions and logs.

## Serial Input Format

### 1) PING line

```text
PING received from: <LLA>
```

### 2) Sensor JSON block

```text
JSON_START
{"ipv6":"fe80::1234", "temp":24.5, "humidity":61}
JSON_END
```

### 3) Antenna log sequence

Recognized lines include:

- `PANID 0x...`
- `Random Quote: "..."`
- `Initialization Completed Successfully.`

## .env Variables

| Key | Description |
|---|---|
| `HOSTNAME` | Sanitized system hostname used as API owner |
| `MAC_ADDRESS` | MAC address of `eth0` without colons |
| `API_SYNC_URL` | ApiSync base URL (`http://` or `https://`) |
| `F4D_BQ_SYNC_URL` | HTTP endpoint used by `DB/f4d_bq_sync.py` for BigQuery sync |

## Checking three-minute windows

Run the offline regression from the project root with `./venv/bin/python tests/check_window_batch.py`. Add `--real-delay` to hold the test writer for 240 seconds. The check uses a temporary DuckDB database and a simulated cloud endpoint.

On the Pi, inspect recent window labels and acknowledgement delays:

```bash
journalctl -u f4d-main.service --since "30 minutes ago" --no-pager --grep='WINDOW (CLOCK|SEALED|SAVED|BQ|RETAINED|WRITE ERROR)|LOCAL BATCH'
```

On Morris, the trial used temporary systemd bind mounts. Before switching to the repository files, inspect `systemctl cat f4d-main.service` and confirm the effective spool path. Preserve pending spool files and check the on-device updater before restarting or rebooting with local-only changes. Verify consecutive window labels and counts around the cutover in the journal and in BigQuery.

## Troubleshooting

- Serial permission issues:
  - Add user to dialout group and reconnect session.

- No packets parsed:
  - Verify sender uses exact `JSON_START` and `JSON_END` markers.

- WebSocket sync errors:
  - Confirm `API_SYNC_URL` and `/ws/ping` reachability.

- Flush writes skipped:
  - Ensure sensor `ipv6` has active metadata in `sensors_metadata` (active experiment rows).

- BigQuery sync skipped or errors:
  - Automatic sync only runs after a **successful** `sensors_data` / `packet_events` write; fix any write/DB permission issues first.
  - Confirm `F4D_BQ_SYNC_URL` and network reachability; check `[BQ SYNC ERROR]` logs.
  - With `--exp` omitted, ensure at least one row in `sensors_metadata` has `Active_Exp = true` and a non-empty `Exp_Name`.

- Virtual freezer sensor not reporting:
  - Confirm `config/freezer_sensor.json` has `"enabled": true` and `main.py` calls `start_virtual_freezer_sensor_thread`.
  - Ensure SPI is enabled and CS/SCK/SO wiring matches the config (`pins.cs`, default `D25`).
  - The configured `lla` must have an active row in `sensors_metadata` (same requirement as serial sensors).

- Freezer alert emails not sent:
  - Check `alerts.enabled`, `email_endpoint`, and `recipients` in `config/freezer_sensor.json`.
  - Verify temperature is above `alert_above_c` and that `max_emails_per_activation` has not been exhausted for the current activation.
  - Look for `[FREEZER ALERT] Email failed` or `Email error` in logs.

## Related repo: device registry in BigQuery

The sibling folder [`users-devices-permission`](../users-devices-permission/README.md) documents a Google Cloud Function that upserts MAC addresses, owners, and related metadata in BigQuery. Field devices identify uploads to the BQ sync service using `HOSTNAME` and `MAC_ADDRESS` from `.env` (written by `initializer/env_initializer.py`), which should stay consistent with how devices are registered upstream.

## Exit from the screen 
- screen -ls
- screen -r XXXXX
- Ctrl + A, then K -> to confirm press "y"

## journal Tricks and commands
- normal journal
  - journalctl -u f4d-main.service -f
- journal with high precision
  - journalctl -u f4d-main.service -o short-precise -f