#!/usr/bin/env python3
"""
Export Nofar's metrics to CSV, one row per sensor and period.

    /home/pi/F4D/venv/bin/python export_nofar.py [output.csv] [database]
"""
import shutil
import sys
import tempfile
import time
from pathlib import Path

import duckdb

out = sys.argv[1] if len(sys.argv) > 1 else "nofar_metrics.csv"
db = sys.argv[2] if len(sys.argv) > 2 else "/home/pi/F4D/DB/local.duckdb"
target = out.replace("'", "''")

# Read from a temporary copy, so the running parser is never locked out of its database.
# A copy taken in the middle of a write may not open, so try a few times.
for attempt in range(5):
    try:
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / "copy.duckdb"
            shutil.copy(db, copy)
            if Path(db + ".wal").exists():
                shutil.copy(db + ".wal", str(copy) + ".wal")
            con = duckdb.connect(str(copy))
            con.execute(f"COPY (SELECT * FROM nofar_metrics ORDER BY Arrival_Time_UTC) TO '{target}' (HEADER)")
            rows = con.execute("SELECT count(*) FROM nofar_metrics").fetchone()[0]
            con.close()
        break
    except (duckdb.Error, OSError):
        if attempt == 4:
            raise
        time.sleep(2)

print(f"{rows} rows written to {out}")
