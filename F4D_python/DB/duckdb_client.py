from contextlib import contextmanager
from time import perf_counter
from pathlib import Path
from datetime import datetime, timezone
import duckdb
import json
import uuid


import subprocess

DB_PATH = "/home/pi/F4D/DB/local.duckdb"

def now_local():
    return datetime.now()

def now_local_seconds():
    return datetime.now().replace(microsecond=0)

def now_local_millis():
    now = datetime.now()
    return now.replace(microsecond=(now.microsecond // 1000) * 1000)


def get_system_timezone() -> str | None:
    try:
        return subprocess.check_output(
            ["timedatectl", "show", "--property=Timezone", "--value"],
            text=True
        ).strip()
    except Exception as e:
        print(f"Failed to read system timezone: {e}")
        return None
    

def get_connection():
    Path("/home/pi/F4D/DB").mkdir(parents=True, exist_ok=True)
    return duckdb.connect(DB_PATH)


def parse_timestamp(value, trim_to_seconds=False):
    """
    Normalize incoming timestamps to LOCAL naive Python datetime objects
    for storage in DuckDB TIMESTAMP columns.

    Rules:
    - Accept Python datetime or ISO-like string
    - Convert trailing Z to +00:00
    - If timezone-aware, convert to local timezone and drop tzinfo
    - If naive, keep as-is
    - Optionally trim to second precision
    """
    if value in (None, "", "null"):
        return None

    if isinstance(value, datetime):
        dt = value
    else:
        try:
            text = str(value).strip()
            if text.endswith("Z"):
                text = text.replace("Z", "+00:00")
            dt = datetime.fromisoformat(text)
        except Exception:
            return None

    if dt.tzinfo is not None:
        dt = dt.astimezone().replace(tzinfo=None)

    if trim_to_seconds:
        dt = dt.replace(microsecond=0)

    return dt



def to_json_text(value):
    if value is None:
        return None
    try:
        return json.dumps(value)
    except Exception:
        return str(value)

def normalize_label(value):
    """
    Always return a JSON string array for Label.
    Examples:
    - "Z0" -> '["Z0"]'
    - ["Z0", "Z1"] -> '["Z0","Z1"]'
    - "[Z0, Z1]" -> '["Z0","Z1"]'
    """
    if value is None:
        return None

    # If already list → serialize
    if isinstance(value, list):
        return json.dumps([str(v).strip() for v in value if str(v).strip()])

    text = str(value).strip()

    # Case: bracket string like "[A, B]"
    if text.startswith("[") and text.endswith("]"):
        inner = text[1:-1]
        parts = [p.strip() for p in inner.split(",") if p.strip()]
        return json.dumps(parts)

    # Case: normal string
    return json.dumps([text])


def make_timebucket(ts: datetime | None):
    if ts is None:
        return None
    return int(ts.strftime("%Y%m%d%H%M"))


@contextmanager
def timing_stage(interval, stage, **details):
    """Emit paired monotonic wall timings; a start alone identifies a running stage."""
    if interval is None:
        yield
        return

    fields = " ".join(f"{key}={value}" for key, value in details.items())
    prefix = f"[DBTIME] interval={interval} stage={stage}"
    print(f"{prefix} event=start {fields}".rstrip(), flush=True)
    started = perf_counter()
    try:
        yield
    except BaseException as exc:
        elapsed = perf_counter() - started
        print(f"{prefix} event=error seconds={elapsed:.6f} error={type(exc).__name__}", flush=True)
        raise
    else:
        elapsed = perf_counter() - started
        print(f"{prefix} event=end seconds={elapsed:.6f}", flush=True)


@contextmanager
def _timed_connection(interval, phase):
    with timing_stage(interval, f"{phase}.open"):
        con = get_connection()
    try:
        yield con
    finally:
        with timing_stage(interval, f"{phase}.close"):
            con.close()


def init_db():
    con = get_connection()
    _init_metadata_schema(con)
    return con


def _init_metadata_schema(con, interval=None):
    with timing_stage(interval, "ddl.sensors_metadata"):
        con.execute("""
        CREATE TABLE IF NOT EXISTS sensors_metadata (
            metadata_id TEXT PRIMARY KEY,
            LLA TEXT NOT NULL,
            Owner TEXT,
            Mac_Address TEXT,
            Exp_ID INTEGER,
            Exp_Name TEXT,
            Exp_Location TEXT,
            Active_Exp BOOLEAN,
            Label TEXT,
            Label_Options TEXT,
            Location TEXT,
            RFID TEXT,
            Coordinates_X DOUBLE,
            Coordinates_Y DOUBLE,
            Coordinates_Z DOUBLE,
            Frequency DOUBLE,
            Is_Active BOOLEAN,
            Is_Valid BOOLEAN,
            Alerted BOOLEAN,
            Battery_Percentage DOUBLE,
            Email_Sent BOOLEAN,
            Last_Seen TIMESTAMP,
            Exp_Started_At TIMESTAMP,
            Exp_Ended_At TIMESTAMP,
            Created_At TIMESTAMP,
            Updated_At TIMESTAMP,
            Snapshot_At TIMESTAMP DEFAULT current_timestamp,
            Source TEXT
        );
        """)

    with timing_stage(interval, "ddl.idx_sensors_metadata_lla"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_sensors_metadata_lla
        ON sensors_metadata (LLA);
        """)

    with timing_stage(interval, "ddl.idx_sensors_metadata_exp_id"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_sensors_metadata_exp_id
        ON sensors_metadata (Exp_ID);
        """)

    with timing_stage(interval, "ddl.idx_sensors_metadata_exp_name"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_sensors_metadata_exp_name
        ON sensors_metadata (Exp_Name);
        """)

    with timing_stage(interval, "ddl.idx_sensors_metadata_lla_exp_id"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_sensors_metadata_lla_exp_id
        ON sensors_metadata (LLA, Exp_ID);
        """)



def get_next_exp_id(con):
    row = con.execute(
        "SELECT COALESCE(MAX(Exp_ID), 0) FROM sensors_metadata"
    ).fetchone()
    return int(row[0]) + 1


def deactivate_experiment_by_id_and_name(con, exp_id, exp_name=None):
    if exp_id is None:
        return 0

    if exp_name:
        count_row = con.execute("""
            SELECT COUNT(*)
            FROM sensors_metadata
            WHERE Exp_ID = ?
              AND Exp_Name = ?
              AND Active_Exp = true
        """, [exp_id, exp_name]).fetchone()

        rows_to_update = int(count_row[0]) if count_row else 0

        con.execute("""
            UPDATE sensors_metadata
            SET
                Active_Exp = false,
                Exp_Ended_At = ?,
                Updated_At = ?,
                Snapshot_At = current_timestamp
            WHERE Exp_ID = ?
              AND Exp_Name = ?
              AND Active_Exp = true
        """, [now_local(), now_local(), exp_id, exp_name])

        return rows_to_update

    count_row = con.execute("""
        SELECT COUNT(*)
        FROM sensors_metadata
        WHERE Exp_ID = ?
          AND Active_Exp = true
    """, [exp_id]).fetchone()

    rows_to_update = int(count_row[0]) if count_row else 0

    con.execute("""
        UPDATE sensors_metadata
        SET
            Active_Exp = false,
            Exp_Ended_At = ?,
            Updated_At = ?,
            Snapshot_At = current_timestamp
        WHERE Exp_ID = ?
          AND Active_Exp = true
    """, [now_local(), now_local(), exp_id])

    return rows_to_update

def collect_conflicting_active_experiments_for_lla(con, lla, exp_id, exp_name):
    if not lla:
        return set()

    rows = con.execute("""
        SELECT DISTINCT Exp_ID, Exp_Name
        FROM sensors_metadata
        WHERE LLA = ?
          AND Active_Exp = true
          AND Exp_ID IS NOT NULL
          AND (
                COALESCE(Exp_ID, -1) <> COALESCE(?, -1)
                OR COALESCE(Exp_Name, '') <> COALESCE(?, '')
          )
    """, [lla, exp_id, exp_name]).fetchall()

    return {
        (int(row[0]), row[1])
        for row in rows
        if row and row[0] is not None
    }

def deactivate_other_active_rows_for_lla(con, lla, exp_id, exp_name):
    if not lla:
        return 0

    count_row = con.execute("""
        SELECT COUNT(*)
        FROM sensors_metadata
        WHERE LLA = ?
          AND Active_Exp = true
          AND (
                COALESCE(Exp_ID, -1) <> COALESCE(?, -1)
                OR COALESCE(Exp_Name, '') <> COALESCE(?, '')
          )
    """, [lla, exp_id, exp_name]).fetchone()

    rows_to_update = int(count_row[0]) if count_row else 0

    con.execute("""
        UPDATE sensors_metadata
        SET
            Active_Exp = false,
            Exp_Ended_At = ?,
            Updated_At = ?,
            Snapshot_At = current_timestamp
        WHERE LLA = ?
          AND Active_Exp = true
          AND (
                COALESCE(Exp_ID, -1) <> COALESCE(?, -1)
                OR COALESCE(Exp_Name, '') <> COALESCE(?, '')
          )
    """, [now_local(), now_local(), lla, exp_id, exp_name])

    return rows_to_update



    
def ensure_boot_row(con, item):
    lla = item.get("LLA")
    if not lla:
        return False

    exists = con.execute("""
        SELECT 1
        FROM sensors_metadata
        WHERE LLA = ?
          AND Exp_ID = 0
        LIMIT 1
    """, [lla]).fetchone()

    if exists:
        return False

    con.execute("""
        INSERT INTO sensors_metadata (
            metadata_id,
            LLA,
            Owner,
            Mac_Address,
            Exp_ID,
            Exp_Name,
            Active_Exp,
            Created_At,
            Snapshot_At,
            Source
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, current_timestamp, ?)
    """, [
        str(uuid.uuid4()),
        lla,
        item.get("Owner"),
        item.get("Mac_Address"),
        0,
        "BOOT",
        False,
        now_local(),
        "boot"
    ])

    return True



def find_existing_active_row(con, lla, exp_id, exp_name):
    if not lla:
        return None

    return con.execute("""
        SELECT metadata_id
        FROM sensors_metadata
        WHERE LLA = ?
          AND Exp_ID = ?
          AND Exp_Name = ?
          AND Active_Exp = true
        LIMIT 1
    """, [lla, exp_id, exp_name]).fetchone()


def update_existing_experiment_row(con, item, exp_id, exp_name):
    lla = item.get("LLA")
    existing = find_existing_active_row(con, lla, exp_id, exp_name)

    if not existing:
        return False

    metadata_id = existing[0]

    con.execute("""
        UPDATE sensors_metadata
        SET
            Owner = ?,
            Mac_Address = ?,
            Exp_Location = ?,
            Active_Exp = ?,
            Label = ?,
            Label_Options = ?,
            Location = ?,
            RFID = ?,
            Coordinates_X = ?,
            Coordinates_Y = ?,
            Coordinates_Z = ?,
            Frequency = ?,
            Is_Active = ?,
            Is_Valid = ?,
            Alerted = ?,
            Battery_Percentage = ?,
            Email_Sent = ?,
            Last_Seen = ?,
            Exp_Started_At = ?,
            Exp_Ended_At = ?,
            Created_At = ?,
            Updated_At = ?,
            Snapshot_At = current_timestamp,
            Source = ?
        WHERE metadata_id = ?
    """, [
        item.get("Owner"),
        item.get("Mac_Address"),
        item.get("Exp_Location"),
        True,
        # item.get("Label"),
        normalize_label(item.get("Label")),
        to_json_text(item.get("Label_Options")),
        item.get("Location"),
        item.get("RFID"),
        item.get("Coordinates_X"),
        item.get("Coordinates_Y"),
        item.get("Coordinates_Z"),
        item.get("Frequency"),
        item.get("Is_Active"),
        item.get("Is_Valid"),
        item.get("Alerted"),
        item.get("Battery_Percentage"),
        item.get("Email_Sent"),
        parse_timestamp(item.get("Last_Seen")),
        parse_timestamp(item.get("Exp_Started_At")),
        None,
        parse_timestamp(item.get("Created_At")),
        parse_timestamp(item.get("Updated_At")),
        "firestore",
        metadata_id
    ])

    return True


def insert_new_experiment_row(con, item, exp_id, exp_name):
    con.execute("""
        INSERT INTO sensors_metadata (
            metadata_id,
            LLA,
            Owner,
            Mac_Address,
            Exp_ID,
            Exp_Name,
            Exp_Location,
            Active_Exp,
            Label,
            Label_Options,
            Location,
            RFID,
            Coordinates_X,
            Coordinates_Y,
            Coordinates_Z,
            Frequency,
            Is_Active,
            Is_Valid,
            Alerted,
            Battery_Percentage,
            Email_Sent,
            Last_Seen,
            Exp_Started_At,
            Exp_Ended_At,
            Created_At,
            Updated_At,
            Snapshot_At,
            Source
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, current_timestamp, ?)
    """, [
        str(uuid.uuid4()),
        item.get("LLA"),
        item.get("Owner"),
        item.get("Mac_Address"),
        exp_id,
        exp_name,
        item.get("Exp_Location"),
        True,
        # item.get("Label"),
        normalize_label(item.get("Label")),
        to_json_text(item.get("Label_Options")),
        item.get("Location"),
        item.get("RFID"),
        item.get("Coordinates_X"),
        item.get("Coordinates_Y"),
        item.get("Coordinates_Z"),
        item.get("Frequency"),
        item.get("Is_Active"),
        item.get("Is_Valid"),
        item.get("Alerted"),
        item.get("Battery_Percentage"),
        item.get("Email_Sent"),
        parse_timestamp(item.get("Last_Seen")),
        parse_timestamp(item.get("Exp_Started_At")),
        None,
        parse_timestamp(item.get("Created_At")),
        parse_timestamp(item.get("Updated_At")),
        "firestore"
    ])


def get_active_experiment_by_name(con, exp_name):
    if not exp_name:
        return None

    return con.execute("""
        SELECT Exp_Name, Exp_ID
        FROM sensors_metadata
        WHERE Exp_Name = ?
          AND Active_Exp = true
          AND Exp_ID > 0
        ORDER BY Exp_ID DESC
        LIMIT 1
    """, [exp_name]).fetchone()

def get_active_experiment_by_lla(con, lla):
    if not lla:
        return None

    row = con.execute("""
        SELECT Exp_ID, Exp_Name
        FROM sensors_metadata
        WHERE LLA = ?
          AND Active_Exp = true
          AND Exp_ID > 0
        ORDER BY Exp_ID DESC
        LIMIT 1
    """, [lla]).fetchone()

    return row if row else None


def deactivate_sensor_row(con, lla, exp_id=None, exp_name=None):
    """
    Deactivate only one sensor row locally.
    Used for replacement flow:
    old sensor becomes inactive, but the rest of the experiment stays active.
    I intentionally did not update Exp_Ended_At
    """
    if not lla:
        return 0

    if exp_id is not None:
        count_row = con.execute("""
            SELECT COUNT(*)
            FROM sensors_metadata
            WHERE LLA = ?
              AND Exp_ID = ?
              AND Active_Exp = true
        """, [lla, exp_id]).fetchone()

        rows_to_update = int(count_row[0]) if count_row else 0

        con.execute("""
            UPDATE sensors_metadata
            SET
                Active_Exp = false,
                Updated_At = ?,
                Snapshot_At = current_timestamp
            WHERE LLA = ?
              AND Exp_ID = ?
              AND Active_Exp = true
        """, [now_local(), lla, exp_id])

        return rows_to_update

    if exp_name:
        count_row = con.execute("""
            SELECT COUNT(*)
            FROM sensors_metadata
            WHERE LLA = ?
              AND Exp_Name = ?
              AND Active_Exp = true
        """, [lla, exp_name]).fetchone()

        rows_to_update = int(count_row[0]) if count_row else 0

        con.execute("""
            UPDATE sensors_metadata
            SET
                Active_Exp = false,
                Updated_At = ?,
                Snapshot_At = current_timestamp
            WHERE LLA = ?
              AND Exp_Name = ?
              AND Active_Exp = true
        """, [now_local(), lla, exp_name])

        return rows_to_update

    return 0

def update_inactive_sensor_row_fields(con, item, exp_id=None, exp_name=None):
    """
    After an inactive row is processed, copy the latest inactive metadata fields
    from Firestore into the matching local DuckDB row.
    This is needed for replacement flow so old sensor can become:
    - Active_Exp = false
    - Is_Active = false
    - Location = '<old>-replaced'
    while keeping experiment history.
    """
    lla = item.get("LLA")
    if not lla:
        return 0

    location = item.get("Location")
    is_active = item.get("Is_Active")
    is_valid = item.get("Is_Valid")
    exp_location = item.get("Exp_Location")
    label = normalize_label(item.get("Label"))
    label_options = to_json_text(item.get("Label_Options"))
    rfid = item.get("RFID")
    coord_x = item.get("Coordinates_X")
    coord_y = item.get("Coordinates_Y")
    coord_z = item.get("Coordinates_Z")
    frequency = item.get("Frequency")
    updated_at = parse_timestamp(item.get("Updated_At")) or now_local()

    if exp_id is not None:
        result = con.execute("""
            UPDATE sensors_metadata
            SET
                Exp_Location = ?,
                Label = ?,
                Label_Options = ?,
                Location = ?,
                RFID = ?,
                Coordinates_X = ?,
                Coordinates_Y = ?,
                Coordinates_Z = ?,
                Frequency = ?,
                Is_Active = ?,
                Is_Valid = ?,
                Updated_At = ?,
                Snapshot_At = current_timestamp
            WHERE LLA = ?
              AND Exp_ID = ?
        """, [
            exp_location,
            label,
            label_options,
            location,
            rfid,
            coord_x,
            coord_y,
            coord_z,
            frequency,
            is_active,
            is_valid,
            updated_at,
            lla,
            exp_id
        ])
        return result.rowcount if hasattr(result, "rowcount") else 0

    if exp_name:
        result = con.execute("""
            UPDATE sensors_metadata
            SET
                Exp_Location = ?,
                Label = ?,
                Label_Options = ?,
                Location = ?,
                RFID = ?,
                Coordinates_X = ?,
                Coordinates_Y = ?,
                Coordinates_Z = ?,
                Frequency = ?,
                Is_Active = ?,
                Is_Valid = ?,
                Updated_At = ?,
                Snapshot_At = current_timestamp
            WHERE LLA = ?
              AND Exp_Name = ?
        """, [
            exp_location,
            label,
            label_options,
            location,
            rfid,
            coord_x,
            coord_y,
            coord_z,
            frequency,
            is_active,
            is_valid,
            updated_at,
            lla,
            exp_name
        ])
        return result.rowcount if hasattr(result, "rowcount") else 0

    return 0



def apply_sensor_metadata_payload(response_payload, exp_id_sync_callback=None):
    if not response_payload.get("ok"):
        raise ValueError(f"Firestore request failed: {response_payload}")

    con = init_db()

    body = response_payload.get("data", {})
    rows = body.get("data", [])

    if not rows:
        return {"status": "no rows"}

    results = []
    skipped_missing_lla = 0
    skipped_unresolved_rows = 0

    active_rows = []
    inactive_rows = []

    for row in rows:
        lla = row.get("LLA")
        if not lla:
            skipped_missing_lla += 1
            continue

        if row.get("Active_Exp") is True:
            active_rows.append(row)
        else:
            inactive_rows.append(row)

    exp_id_map = {}

    # Resolve Exp_ID per active experiment name
    for row in active_rows:
        exp_name = row.get("Exp_Name")
        firestore_exp_id = row.get("Exp_ID")

        if not exp_name:
            skipped_unresolved_rows += 1
            continue

        if exp_name in exp_id_map:
            continue

        current_active = get_active_experiment_by_name(con, exp_name)

        if current_active:
            _, exp_id = current_active
        else:
            try:
                exp_id = int(firestore_exp_id) if firestore_exp_id not in (None, "", "null") else None
            except (TypeError, ValueError):
                exp_id = None

            if exp_id is None:
                exp_id = get_next_exp_id(con)

        exp_id_map[exp_name] = exp_id

    active_rows_for_sync = {}
    llas_with_new_active_row  = set()
    conflicting_experiments_to_close = set()
    stop_experiments_to_close = set()

    # First process ALL active rows
    for row in active_rows:
        lla = row.get("LLA")
        exp_name = row.get("Exp_Name")

        if not exp_name:
            results.append({
                "lla": lla,
                "status": "skipped_active_missing_exp_name"
            })
            continue

        exp_id = exp_id_map.get(exp_name)
        if exp_id is None:
            results.append({
                "lla": lla,
                "status": "skipped_active_missing_exp_id",
                "exp_name": exp_name
            })
            continue

        conflicting_experiments = collect_conflicting_active_experiments_for_lla(
            con=con,
            lla=lla,
            exp_id=exp_id,
            exp_name=exp_name
        )

        conflicting_experiments_to_close.update(conflicting_experiments)

        closed_conflicting_rows = deactivate_other_active_rows_for_lla(
            con=con,
            lla=lla,
            exp_id=exp_id,
            exp_name=exp_name
        )

        was_updated = update_existing_experiment_row(con, row, exp_id, exp_name)

        if was_updated:
            row_status = "active_row_updated"
        else:
            insert_new_experiment_row(con, row, exp_id, exp_name)
            row_status = "active_row_inserted"

        llas_with_new_active_row.add(lla)

        active_rows_for_sync.setdefault(exp_name, {
            "exp_id": exp_id,
            "rows": []
        })
        active_rows_for_sync[exp_name]["rows"].append(row)

        results.append({
            "lla": lla,
            "status": row_status,
            "exp_name": exp_name,
            "exp_id": exp_id,
            "closed_conflicting_rows": closed_conflicting_rows
        })

    # Then process inactive rows
    for row in inactive_rows:
        lla = row.get("LLA")
        exp_name = row.get("Exp_Name")
        firestore_exp_id = row.get("Exp_ID")

        try:
            exp_id = int(firestore_exp_id) if firestore_exp_id not in (None, "", "null") else None
        except (TypeError, ValueError):
            exp_id = None

        # Stop Fallback:
        # If firestore sends empty experiment metadata for an inactive row,
        # resolve the currently active local experimnet for this LLA and close that.

        is_empty_stop_payload = exp_id is None and not exp_name 

        if is_empty_stop_payload:
            local_active = get_active_experiment_by_lla(con, lla) # local_active is a tuple of (exp_id, exp_name) or None
            if local_active:
                exp_id, exp_name = local_active 
                stop_experiments_to_close.add((exp_id, exp_name)) # adds to a set to be processed at the end of the function

        # If this LLA already got a new active row in the same payload,
        # do not let the inactive row interfere with the new experiment state.
        if lla in llas_with_new_active_row :
            inactive_fields_updated = update_inactive_sensor_row_fields(
                con=con,
                item=row,
                exp_id=exp_id,
                exp_name=exp_name
            )
            
            boot_added = ensure_boot_row(con, row)
            
            results.append({
                "lla": lla,
                "status": "inactive_row_skipped_deactivation_due_to_new_active_row",
                "exp_name": exp_name,
                "exp_id": exp_id,
                "boot_row_added": boot_added
            })
            
            continue

        if is_empty_stop_payload:
            boot_added = ensure_boot_row(con, row)
            
            results.append({
                "lla": lla,
                "status": "inactive_stop_candidate_collected",
                "exp_name": exp_name,
                "exp_id": exp_id,
                "boot_row_added": boot_added
            })
            continue
        
        deactivated_count = deactivate_sensor_row(
            con=con,
            lla=lla,
            exp_id=exp_id,
            exp_name=exp_name
        )

        inactive_fields_updated = update_inactive_sensor_row_fields(
            con=con,
            item=row,
            exp_id=exp_id,
            exp_name=exp_name
        )

        boot_added = ensure_boot_row(con, row)

        results.append({
            "lla": lla,
            "status": "inactive_row_processed",
            "exp_name": exp_name,
            "exp_id": exp_id,
            "deactivated_rows": deactivated_count,
            "boot_row_added": boot_added
        })

    ## run the varification to stop old experiments with active rows but different name
    new_active_exp_pairs = {
        (exp_id, exp_name)
        for exp_name, exp_id in exp_id_map.items()
        }


    for stop_exp_id, stop_exp_name in stop_experiments_to_close:
        if (stop_exp_id, stop_exp_name) not in new_active_exp_pairs:
            deactivated_count = deactivate_experiment_by_id_and_name(
                con=con,
                exp_id=stop_exp_id,
                exp_name=stop_exp_name
                )
            results.append({
                "status": "stop_experiment_deactivated",
                "exp_id": stop_exp_id,
                "exp_name": stop_exp_name,
                "deactivated_rows": deactivated_count
                })

    for old_exp_id, old_exp_name in conflicting_experiments_to_close:
        if (old_exp_id, old_exp_name) not in new_active_exp_pairs:
            deactivated_count = deactivate_experiment_by_id_and_name(
                con=con,
                exp_id=old_exp_id,
                exp_name=old_exp_name
            )
            results.append({
                "status": "conflicting_experiment_deactivated",
                "exp_id": old_exp_id,
                "exp_name": old_exp_name,
                "deactivated_rows": deactivated_count
            })

    
    firestore_exp_id_sync = []

    if exp_id_sync_callback:
        for exp_name, payload in active_rows_for_sync.items():
            try:
                sync_result = exp_id_sync_callback(
                    exp_name=exp_name,
                    exp_id=payload["exp_id"],
                    rows=payload["rows"]
                )
            except Exception as e:
                sync_result = {
                    "status": "error",
                    "exp_name": exp_name,
                    "message": str(e)
                }

            firestore_exp_id_sync.append(sync_result)

    return {
        "status": "row_level_metadata_processed",
        "rows_processed": len(results),
        "skipped_missing_lla": skipped_missing_lla,
        "skipped_unresolved_rows": skipped_unresolved_rows,
        "results": results,
        "firestore_exp_id_sync": firestore_exp_id_sync
    }


def init_sensors_data_table(con, interval=None):
    """
    Initialize the sensors_data table if it does not exist.
    """
    with timing_stage(interval, "ddl.sensors_data"):
        con.execute("""
        CREATE TABLE IF NOT EXISTS sensors_data (
            row_id TEXT PRIMARY KEY,
            Timestamp TIMESTAMP,
            TimeBucket BIGINT,
            Last_Packet_Time TIMESTAMP,
            LLA TEXT NOT NULL,
            Owner TEXT,
            Mac_Address TEXT,
            Time_Zone TEXT,
            Exp_ID INTEGER,
            Exp_Name TEXT,
            Exp_Location TEXT,
            Label TEXT,
            Label_Options TEXT,
            Location TEXT,
            RFID TEXT,
            Coordinates_X DOUBLE,
            Coordinates_Y DOUBLE,
            Coordinates_Z DOUBLE,
            Variable TEXT NOT NULL,
            Value DOUBLE,
            Package_Count_3min INTEGER,
            Source TEXT
        );
        """)

    with timing_stage(interval, "ddl.idx_sensors_data_lla"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_sensors_data_lla
        ON sensors_data (LLA);
        """)

    with timing_stage(interval, "ddl.idx_sensors_data_exp_id"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_sensors_data_exp_id
        ON sensors_data (Exp_ID);
        """)

    with timing_stage(interval, "ddl.idx_sensors_data_variable"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_sensors_data_variable
        ON sensors_data (Variable);
        """)

    with timing_stage(interval, "ddl.idx_sensors_data_timestamp"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_sensors_data_timestamp
        ON sensors_data (Timestamp);
        """)

    with timing_stage(interval, "ddl.idx_sensors_data_timebucket"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_sensors_data_timebucket
        ON sensors_data (TimeBucket);
        """)

def init_packet_events_table(con, interval=None):
    with timing_stage(interval, "ddl.packet_events"):
        con.execute("""
        CREATE TABLE IF NOT EXISTS packet_events (
            row_id TEXT PRIMARY KEY,
            Interval_Timestamp TIMESTAMP,
            TimeBucket BIGINT,
            Packet_Arrival_Time TIMESTAMP,
            LLA TEXT NOT NULL,
            Owner TEXT,
            Mac_Address TEXT,
            Time_Zone TEXT,
            Exp_ID INTEGER,
            Exp_Name TEXT,
            Exp_Location TEXT,
            Label TEXT,
            Label_Options TEXT,
            Location TEXT,
            RFID TEXT,
            Coordinates_X DOUBLE,
            Coordinates_Y DOUBLE,
            Coordinates_Z DOUBLE,
            Packet_Order_In_LLA_Interval INTEGER,
            Packet_Order_Global_Interval INTEGER,
            Packet_Count_3min INTEGER,
            Source TEXT
        );
        """)

    with timing_stage(interval, "ddl.idx_packet_events_lla"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_packet_events_lla
        ON packet_events (LLA);
        """)

    with timing_stage(interval, "ddl.idx_packet_events_exp_id"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_packet_events_exp_id
        ON packet_events (Exp_ID);
        """)

    with timing_stage(interval, "ddl.idx_packet_events_interval"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_packet_events_interval
        ON packet_events (Interval_Timestamp);
        """)

    with timing_stage(interval, "ddl.idx_packet_events_timebucket"):
        con.execute("""
        CREATE INDEX IF NOT EXISTS idx_packet_events_timebucket
        ON packet_events (TimeBucket);
        """)


def get_active_metadata_by_lla(con, lla: str):
    if not lla:
        return None

    return con.execute("""
        SELECT
            LLA,
            Owner,
            Mac_Address,
            Exp_ID,
            Exp_Name,
            Exp_Location,
            Label,
            Label_Options,
            Location,
            RFID,
            Coordinates_X,
            Coordinates_Y,
            Coordinates_Z,
            Active_Exp
        FROM sensors_metadata
        WHERE LLA = ?
          AND Active_Exp = true
          AND Exp_ID > 0
        ORDER BY Snapshot_At DESC, Updated_At DESC, Exp_ID DESC
        LIMIT 1
    """, [lla]).fetchone()

def read_active_metadata_snapshot():
    """Latest active row per LLA, using the same precedence as the legacy lookup."""
    with _timed_connection(None, "metadata") as con:
        _init_metadata_schema(con)
        rows = con.execute("""
            SELECT LLA,
            Owner,
            Mac_Address,
            Exp_ID,
            Exp_Name,
            Exp_Location,
            Label,
            Label_Options,
            Location,
            RFID,
            Coordinates_X,
            Coordinates_Y,
            Coordinates_Z,
            Active_Exp
            FROM sensors_metadata
            WHERE Active_Exp AND Exp_ID > 0
            QUALIFY ROW_NUMBER() OVER (
                PARTITION BY LLA ORDER BY Snapshot_At DESC, Updated_At DESC, Exp_ID DESC
            ) = 1
        """).fetchall()
    return {row[0]: row for row in rows}


def prepare_closed_window(window):
    # A replay after a crash must generate exactly the same primary keys.
    namespace = uuid.UUID(window["id"])
    def stable_id(kind, lla, key):
        identity = json.dumps([kind, lla, key], separators=(",", ":"))
        return str(uuid.uuid5(namespace, identity))

    end = datetime.fromisoformat(window["end_local"])
    return _prepare_rows(None, window["sensors"], end, window["metadata"], stable_id)


SENSOR_COLUMNS = """
    row_id, Timestamp, TimeBucket, Last_Packet_Time, LLA, Owner, Mac_Address,
    Time_Zone, Exp_ID, Exp_Name, Exp_Location, Label, Label_Options, Location,
    RFID, Coordinates_X, Coordinates_Y, Coordinates_Z, Variable, Value,
    Package_Count_3min, Source
"""
EVENT_COLUMNS = """
    row_id, Interval_Timestamp, TimeBucket, Packet_Arrival_Time, LLA, Owner,
    Mac_Address, Time_Zone, Exp_ID, Exp_Name, Exp_Location, Label, Label_Options,
    Location, RFID, Coordinates_X, Coordinates_Y, Coordinates_Z,
    Packet_Order_In_LLA_Interval, Packet_Order_Global_Interval, Packet_Count_3min, Source
"""


def _insert_batches(con, table, columns, rows, interval=None):
    for start in range(0, len(rows), 128):
        batch = rows[start:start + 128]
        group = "(" + ", ".join(["?"] * len(batch[0])) + ")"
        values = ", ".join([group] * len(batch))
        params = [value for row in batch for value in row]
        with timing_stage(interval, f"insert.{table}.sql", batch=start // 128 + 1, rows=len(batch)):
            con.execute(
                f"INSERT INTO {table} ({columns}) VALUES {values} "
                "ON CONFLICT (row_id) DO NOTHING", params
            )


def save_interval(prepared, interval_timestamp=None):
    sensor_rows, event_rows, result = prepared
    with timing_stage(interval_timestamp, "save.total", measurements=len(sensor_rows), events=len(event_rows)):
        with _timed_connection(interval_timestamp, "save") as con:
            init_sensors_data_table(con, interval_timestamp)
            init_packet_events_table(con, interval_timestamp)
            with timing_stage(interval_timestamp, "transaction.begin"):
                con.execute("BEGIN TRANSACTION")
            with timing_stage(interval_timestamp, "insert.sensors_data.total", rows=len(sensor_rows)):
                _insert_batches(con, "sensors_data", SENSOR_COLUMNS, sensor_rows, interval_timestamp)
            with timing_stage(interval_timestamp, "insert.packet_events.total", rows=len(event_rows)):
                _insert_batches(con, "packet_events", EVENT_COLUMNS, event_rows, interval_timestamp)
            with timing_stage(interval_timestamp, "transaction.commit"):
                con.execute("COMMIT")
    return result


def write_flash_buffer_to_sensors_data(flash_buffer, interval_timestamp):
    prepared = prepare_interval(flash_buffer, interval_timestamp)
    return save_interval(prepared, interval_timestamp)


def prepare_interval(flash_buffer, interval_timestamp):
    with timing_stage(interval_timestamp, "prepare.total", sensors=len(flash_buffer)):
        with _timed_connection(interval_timestamp, "prepare") as con:
            _init_metadata_schema(con, interval_timestamp)
            return _prepare_rows(con, flash_buffer, interval_timestamp)


def _prepare_rows(con, flash_buffer, interval_timestamp, metadata_by_lla=None, row_id=None):
    sensor_rows = []
    event_rows = []

    sensors_rows_inserted = 0
    packet_event_rows_inserted = 0
    skipped_missing_metadata = 0
    skipped_inactive = 0
    skipped_invalid_value = 0
    processed_sensors = 0
    
    with timing_stage(interval_timestamp, "prepare.clock_and_timezone"):
        interval_timestamp = parse_timestamp(interval_timestamp, trim_to_seconds=True)
        timebucket = make_timebucket(interval_timestamp)
        time_zone = get_system_timezone()

    active_sensor_rows = []
    all_packet_events = []

    lookup_seconds = 0.0
    lookup_count = 0
    max_lookup_seconds = 0.0
    with timing_stage(interval_timestamp, "prepare.enrich_sensors"):
        for lla, sensor_info in flash_buffer.items():
            started = perf_counter()
            if metadata_by_lla is None:
                metadata = get_active_metadata_by_lla(con, lla)
            else:
                metadata = metadata_by_lla.get(lla)
            elapsed = perf_counter() - started
            lookup_count += 1
            lookup_seconds += elapsed
            max_lookup_seconds = max(max_lookup_seconds, elapsed)

            if not metadata:
                skipped_missing_metadata += 1
                continue

            (
                meta_lla,
                owner,
                mac_address,
                exp_id,
                exp_name,
                exp_location,
                label,
                label_options,
                location,
                rfid,
                coord_x,
                coord_y,
                coord_z,
                active_exp
            ) = metadata

            if not active_exp or exp_id is None or exp_id <= 0:
                skipped_inactive += 1
                continue

            packet_count = sensor_info.get("packet_count", 0)
            last_packet_time = parse_timestamp(sensor_info.get("last_packet_time"))
            packet = sensor_info.get("packet", {})
            packet_events = sensor_info.get("packet_events", [])

            active_sensor_rows.append({
                "LLA": meta_lla,
                "Owner": owner,
                "Mac_Address": mac_address,
                "Exp_ID": exp_id,
                "Exp_Name": exp_name,
                "Exp_Location": exp_location,
                "Label": label,
                "Label_Options": label_options,
                "Location": location,
                "RFID": rfid,
                "Coordinates_X": coord_x,
                "Coordinates_Y": coord_y,
                "Coordinates_Z": coord_z,
                "packet_count": packet_count,
                "last_packet_time": last_packet_time,
                "packet": packet,
                "packet_events": packet_events,
            })

    print(
        f"[DBTIME] interval={interval_timestamp} stage=lookup.active_metadata "
        f"event=aggregate calls={lookup_count} seconds={lookup_seconds:.6f} "
        f"max_seconds={max_lookup_seconds:.6f}", flush=True,
    )

    with timing_stage(interval_timestamp, "prepare.expand_events"):
        for sensor_row in active_sensor_rows:
            for event in sensor_row["packet_events"]:
                all_packet_events.append({
                    "LLA": sensor_row["LLA"],
                    "Owner": sensor_row["Owner"],
                    "Mac_Address": sensor_row["Mac_Address"],
                    "Exp_ID": sensor_row["Exp_ID"],
                    "Exp_Name": sensor_row["Exp_Name"],
                    "Exp_Location": sensor_row["Exp_Location"],
                    "Label": sensor_row["Label"],
                    "Label_Options": sensor_row["Label_Options"],
                    "Location": sensor_row["Location"],
                    "RFID": sensor_row["RFID"],
                    "Coordinates_X": sensor_row["Coordinates_X"],
                    "Coordinates_Y": sensor_row["Coordinates_Y"],
                    "Coordinates_Z": sensor_row["Coordinates_Z"],
                    "Packet_Arrival_Time": parse_timestamp(event.get("Packet_Arrival_Time")),
                    "Packet_Order_In_LLA_Interval": event.get("Packet_Order_In_LLA_Interval"),
                    "Packet_Count_3min": sensor_row["packet_count"],
                })

    with timing_stage(interval_timestamp, "prepare.sort_and_number_events"):
        all_packet_events.sort(
            key=lambda x: (
                x["Packet_Arrival_Time"] or datetime.min,
                x["LLA"]
            )
        )

        for idx, event in enumerate(all_packet_events, start=1):
            event["Packet_Order_Global_Interval"] = idx

    with timing_stage(interval_timestamp, "prepare.measurement_rows"):
        for sensor_row in active_sensor_rows:
            processed_sensors += 1
            lla = sensor_row["LLA"]

            for variable, value in sensor_row["packet"].items():
                # Skip items / non-srnros fields if needed (when opt_3001 not connected and sends null)
                if value is None:
                    # print(f"[Debug null sensor] {lla} | {variable} is null in this interval, skipping")
                    skipped_invalid_value += 1
                    continue
                

                try:
                    numeric_value = float(value)
                except (TypeError, ValueError):
                    print(f"[Debug invalid value] {lla} | {variable} = {value}, skipping")
                    skipped_invalid_value += 1
                    continue

                sensor_rows.append([
                    row_id("value", lla, variable) if row_id else str(uuid.uuid4()),
                    interval_timestamp,
                    timebucket,
                    sensor_row["last_packet_time"],
                    sensor_row["LLA"],
                    sensor_row["Owner"],
                    sensor_row["Mac_Address"],
                    time_zone,
                    sensor_row["Exp_ID"],
                    sensor_row["Exp_Name"],
                    sensor_row["Exp_Location"],
                    sensor_row["Label"],
                    sensor_row["Label_Options"],
                    sensor_row["Location"],
                    sensor_row["RFID"],
                    sensor_row["Coordinates_X"],
                    sensor_row["Coordinates_Y"],
                    sensor_row["Coordinates_Z"],
                    variable,
                    numeric_value,
                    sensor_row["packet_count"],
                    "flash_buffer"
                ])

                sensors_rows_inserted += 1

    with timing_stage(interval_timestamp, "prepare.event_rows"):
        for event in all_packet_events:
            event_rows.append([
                row_id("event", event["LLA"], event["Packet_Order_In_LLA_Interval"]) if row_id else str(uuid.uuid4()),
                interval_timestamp,
                timebucket,
                event["Packet_Arrival_Time"],
                event["LLA"],
                event["Owner"],
                event["Mac_Address"],
                time_zone,
                event["Exp_ID"],
                event["Exp_Name"],
                event["Exp_Location"],
                event["Label"],
                event["Label_Options"],
                event["Location"],
                event["RFID"],
                event["Coordinates_X"],
                event["Coordinates_Y"],
                event["Coordinates_Z"],
                event["Packet_Order_In_LLA_Interval"],
                event["Packet_Order_Global_Interval"],
                event["Packet_Count_3min"],
                "flash_buffer"
            ])

            packet_event_rows_inserted += 1

    return sensor_rows, event_rows, {
        "status": "ok",
        "processed_sensors": processed_sensors,
        "sensors_data_rows_inserted": sensors_rows_inserted,
        "packet_event_rows_inserted": packet_event_rows_inserted,
        "skipped_missing_metadata": skipped_missing_metadata,
        "skipped_inactive": skipped_inactive,
        "skipped_invalid_value": skipped_invalid_value
    }
