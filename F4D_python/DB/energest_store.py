"""
energest_store.py: stores the C7 SP Energest reports that the c7u BER prints as
ENERGEST_JSON_START {...} ENERGEST_JSON_END (one report per SP every 60 s), one row per report, in its own table
energest_reports. It does not touch sensors_data, packet_events, the flash buffer or the BigQuery sync.
Not gated on sensors_metadata: Exp_ID / Exp_Name are attached when an active row exists, else NULL.
Connection: through duckdb_client.get_connection(), the same path and settings as the rest of the service.
"""
import json
import uuid
from datetime import datetime, timezone
from threading import Lock

from . import duckdb_client

ENERGEST_FIELDS = (
    "cpu", "lpm", "deep_lpm", "radio_tx", "radio_rx",
    "total_time", "period_time", "period_count",
)
_LOCK = Lock()


def init_energest_table(con):
    con.execute("""
    CREATE TABLE IF NOT EXISTS energest_reports (
        row_id TEXT PRIMARY KEY,
        Arrival_Time_UTC TIMESTAMP,
        LLA TEXT NOT NULL,
        cpu UBIGINT,
        lpm UBIGINT,
        deep_lpm UBIGINT,
        radio_tx UBIGINT,
        radio_rx UBIGINT,
        total_time UBIGINT,
        period_time UBIGINT,
        period_count UBIGINT,
        Exp_ID INTEGER,
        Exp_Name TEXT,
        Source TEXT,
        Raw_JSON TEXT
    );
    """)
    con.execute("""
    CREATE INDEX IF NOT EXISTS idx_energest_reports_lla
    ON energest_reports (LLA);
    """)


def validate_energest(json_str: str):
    """Return (report_dict, None) or (None, reason). A report is valid only if it is a JSON object with a
    non-empty string ipv6 and all eight fields as non-negative integers below 2**32 (the BER prints uint32)."""
    try:
        d = json.loads(json_str)
    except json.JSONDecodeError as e:
        return None, f"invalid JSON ({e.msg})"
    if not isinstance(d, dict):
        return None, "not a JSON object"
    ipv6 = d.get("ipv6")
    if not isinstance(ipv6, str) or not ipv6:
        return None, "missing ipv6"
    out = {"ipv6": ipv6}
    for k in ENERGEST_FIELDS:
        v = d.get(k)
        if isinstance(v, bool) or not isinstance(v, int) or v < 0 or v >= 2 ** 32:
            return None, f"field {k} missing or not a uint32 ({v!r})"
        out[k] = v
    return out, None


PENDING_MAX = 200
# Reports whose write failed (for example the file held read_only by run_sync on the flush thread: DuckDB refuses a
# connection with a different read_only setting in the same process). They are written first at the next report.
# Bounded: past PENDING_MAX the oldest is dropped, with one log line per drop. In memory only: lost on a service restart.
_PENDING = []


def pending_count() -> int:
    with _LOCK:
        return len(_PENDING)


def write_energest_report(report: dict, raw_json: str, con=None) -> str:
    """Queue this report behind any pending ones and write them all, oldest first, in one transaction.
    On success the pending list is emptied and the new row_id is returned. On failure every report stays pending
    (none is half-written) and the exception is raised to the caller, which logs one line."""
    item = (str(uuid.uuid4()), datetime.now(timezone.utc).replace(tzinfo=None), dict(report), raw_json)
    own = con is None
    with _LOCK:
        _PENDING.append(item)
        while len(_PENDING) > PENDING_MAX:
            dropped = _PENDING.pop(0)
            print(f"[ENERGEST] pending list full ({PENDING_MAX}), oldest dropped: {dropped[2].get('ipv6')} "
                  f"period {dropped[2].get('period_count')}")
        if own:
            con = duckdb_client.get_connection()
        try:
            init_energest_table(con)
            con.execute("BEGIN TRANSACTION")
            try:
                for row_id, arrival, rep, raw in _PENDING:
                    exp_id = exp_name = None
                    try:
                        meta = duckdb_client.get_active_metadata_by_lla(con, rep["ipv6"])
                        if meta:
                            exp_id, exp_name = meta[3], meta[4]
                    except Exception:
                        pass  # sensors_metadata may not exist yet; the report is kept without experiment fields
                    con.execute(
                        "INSERT INTO energest_reports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        [row_id, arrival, rep["ipv6"]] + [rep[k] for k in ENERGEST_FIELDS]
                        + [exp_id, exp_name, "ber_serial", raw],
                    )
                con.execute("COMMIT")
            except Exception:
                try:
                    con.execute("ROLLBACK")
                except Exception:
                    pass
                raise
            _PENDING.clear()
            return item[0]
        finally:
            if own:
                con.close()
