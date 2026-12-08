"""
Stores Nofar's metrics in the local DuckDB, in their own table and view:

    nofar_reports   one row per datagram (as received)
    nofar_metrics   view: one row per sensor and period, the 4 datagrams merged

Columns of a datagram that did not arrive stay NULL. Other tables are not touched.
"""
import json
from datetime import datetime, timezone
from threading import Lock

from . import duckdb_client

# The 56 words of the datagrams, in the order of nofar-wire.h.
# Word 0 is printed as parent + rank, word 1 as dag_version + instance_id + parent_switches.
_TX = ("eb", "dio", "dao", "dao_ack", "probing", "ka", "dis", "data", "fwd_data", "telemetry", "other_type")
_SF = ("silent", "forme", "overheard", "silent_ticks", "forme_ticks", "overheard_ticks", "ack_ticks")

WORDS = [("parent", "rank"), ("dag_version", "instance_id", "parent_switches"),
         ("tx_other",), ("rx_other",), ("scan_ticks",)]
WORDS += [(f"tx_{t}_{kind}",) for t in _TX for kind in ("ticks", "ackwait")]
WORDS += [(f"sf{s}_{f}",) for s in range(4) for f in _SF]
WORDS += [()]  # spare

METRICS = [name for word in WORDS for name in word]

PENDING_MAX = 400
_PENDING = []  # reports whose write failed, written together with the next one
_LOCK = Lock()


def _is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def validate_nofar(json_str: str):
    """Return (report, None) or (None, reason)."""
    try:
        d = json.loads(json_str)
    except json.JSONDecodeError as e:
        return None, f"invalid JSON ({e.msg})"
    if not isinstance(d, dict) or not isinstance(d.get("ipv6"), str) or not d["ipv6"]:
        return None, "missing ipv6"
    for k in ("period_count", "part", "parts", "from", "count"):
        if not _is_int(d.get(k)) or d[k] < 0:
            return None, f"bad field {k}"
    if not (d["part"] < d["parts"] <= 5 and d["count"] >= 1 and d["from"] + d["count"] <= len(WORDS)):
        return None, "part or word range out of bounds"

    report = {k: d[k] for k in ("ipv6", "period_count", "part", "parts")}
    for name in METRICS:
        report[name] = None
    # The BER does not print zero values: inside the range of this datagram, a missing field is 0.
    for word in WORDS[d["from"]:d["from"] + d["count"]]:
        for name in word:
            value = d.get(name, "0000" if name == "parent" else 0)
            if name == "parent":
                if not isinstance(value, str):
                    return None, "bad field parent"
            elif not _is_int(value) or not -2 ** 31 <= value < 2 ** 32:
                return None, f"bad field {name}"
            report[name] = value
    return report, None


def init_nofar_tables(con):
    columns = ", ".join(f'"{m}" {"TEXT" if m == "parent" else "BIGINT"}' for m in METRICS)
    con.execute(f"""
        CREATE TABLE IF NOT EXISTS nofar_reports (
            Arrival_Time_UTC TIMESTAMP, LLA TEXT NOT NULL, period_count BIGINT, part INTEGER, parts INTEGER,
            {columns},
            Exp_ID INTEGER, Exp_Name TEXT, Raw_JSON TEXT
        )
    """)
    merged = ", ".join(f'max("{m}") AS "{m}"' for m in METRICS)
    # A sensor that reboots counts periods from the start again, so datagrams
    # more than 45 seconds apart are never merged.
    con.execute(f"""
        CREATE VIEW IF NOT EXISTS nofar_metrics AS
        WITH a AS (
            SELECT *, CASE WHEN Arrival_Time_UTC - lag(Arrival_Time_UTC) OVER w > INTERVAL 45 SECOND
                           THEN 1 ELSE 0 END AS gap
            FROM nofar_reports
            WINDOW w AS (PARTITION BY LLA, period_count ORDER BY Arrival_Time_UTC)
        ), b AS (
            SELECT *, sum(gap) OVER (PARTITION BY LLA, period_count ORDER BY Arrival_Time_UTC) AS run
            FROM a
        )
        SELECT min(Arrival_Time_UTC) AS Arrival_Time_UTC, LLA, period_count,
               count(DISTINCT part) AS parts_received, max(parts) AS parts,
               {merged},
               max(Exp_ID) AS Exp_ID, max(Exp_Name) AS Exp_Name
        FROM b
        GROUP BY LLA, period_count, run
    """)


def write_nofar_report(report: dict, raw_json: str, con=None):
    arrival = datetime.now(timezone.utc).replace(tzinfo=None)
    own = con is None
    with _LOCK:
        _PENDING.append((arrival, dict(report), raw_json))
        del _PENDING[:-PENDING_MAX]
        if own:
            con = duckdb_client.get_connection()
        try:
            init_nofar_tables(con)
            con.execute("BEGIN TRANSACTION")
            try:
                for when, rep, raw in _PENDING:
                    exp_id = exp_name = None
                    try:
                        meta = duckdb_client.get_active_metadata_by_lla(con, rep["ipv6"])
                        if meta:
                            exp_id, exp_name = meta[3], meta[4]
                    except Exception:
                        pass  # no metadata table: keep the report without experiment fields
                    row = [when, rep["ipv6"], rep["period_count"], rep["part"], rep["parts"]]
                    row += [rep[m] for m in METRICS] + [exp_id, exp_name, raw]
                    con.execute(f"INSERT INTO nofar_reports VALUES ({', '.join('?' * len(row))})", row)
                con.execute("COMMIT")
            except Exception:
                con.execute("ROLLBACK")
                raise
            _PENDING.clear()
        finally:
            if own:
                con.close()
