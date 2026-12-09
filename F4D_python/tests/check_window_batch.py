"""Offline regression: real DuckDB, real uploader serialization, simulated cloud endpoint."""
import argparse
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timezone
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import uuid
from threading import Event
import time
from types import ModuleType
from unittest.mock import patch

import duckdb

ROOT = Path(__file__).resolve().parents[1]


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / file)
    obj = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(obj)
    return obj


def stub(name, **attrs):
    obj = ModuleType(name)
    vars(obj).update(attrs)
    return obj


def check(directory, real_delay):
    database = str(directory / "test.duckdb")
    spool = directory / "pending"
    spool.mkdir()
    db = module("test_db", "DB/duckdb_client.py")
    flash = module("test_flash", "DB/flash_memory.py")
    uploader = module("test_upload", "DB/f4d_bq_sync.py")
    db.get_connection = lambda: duckdb.connect(database)
    db.get_system_timezone = lambda: "test-local"
    uploader.load_env_file = lambda path: {"HOSTNAME": "owner", "MAC_ADDRESS": "mac", "F4D_BQ_SYNC_URL": "test"}
    cloud = defaultdict(list)
    def endpoint(url, payload):
        table = payload["table_name"]
        column = "Timestamp" if table == "F4D_sensors_data" else "Interval_Timestamp"
        if payload["action"] == "get_last_timestamp":
            latest = max((r[column] for r in cloud[table] if r["Exp_Name"] == payload["experiment_name"]), default=None)
            return {"status": "success", "last_timestamp": latest}
        assert payload["action"] == "upload_rows"
        cloud[table].extend(payload["rows"])
        return {"status": "success"}
    uploader.post_json = endpoint
    modules = {
        "DB": stub("DB", run_sync=lambda **kw: uploader.run_sync(db_path=database, **kw)),
        "DB.flash_memory": flash, "DB.duckdb_client": db,
        "services.device_service": stub("device", send_device_heartbeat=None),
        "services.device_state": stub("state", update_stream_state=None, is_live=None),
        "services.last_package_cache": stub("cache", pop_last_package_cache_snapshot=None),
        "services.metadata_service": stub("meta", sync_metadata_for_interval=None),
        "sync.ApiSync_client": stub("sync", enqueue_last_package_batch=None),
    }
    with patch.dict(sys.modules, modules):
        service = module("test_service", "services/flush_service.py")
    with closing(db.init_db()) as con:
        for i in (1, 2):
            con.execute("INSERT INTO sensors_metadata (metadata_id, LLA, Owner, Mac_Address, Exp_ID, Exp_Name, Active_Exp) VALUES (?, ?, 'owner', 'mac', ?, ?, true)",
                        [str(i), f"s{i}", i, f"exp{i}"])
    end = int(datetime(2026, 12, 6, 13, 39).timestamp())
    wall = [end - 100.0]
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.fromtimestamp(wall[0], tz)
    flash.datetime = Clock
    metadata = db.read_active_metadata_snapshot()
    flash.publish_metadata(metadata)
    waiting = deque()

    def packet(offset, sensor, **fields):
        wall[0] = end + offset
        flash.update_flash_memory({"ipv6": sensor, **fields})

    packet(-100, "s1", value=1)
    packet(-0.001, "s1", value=2, extra=7)
    packet(-0.001, "s2", value=10)
    # New packet arrives exactly on the boundary before scheduler gets CPU.
    packet(0, "s1", value=3)
    service.seal_due(spool, waiting, end + 0.05)
    first = next(spool.glob("*.json"))
    first_data = first.read_bytes()
    blocked, release = Event(), Event()
    insert = db._insert_batches
    def slow_insert(con, table, columns, rows, interval=None):
        if not blocked.is_set():
            blocked.set()
            if real_delay:
                time.sleep(240)
            else:
                assert release.wait(30)
        return insert(con, table, columns, rows, interval)
    db._insert_batches = slow_insert
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(service.write_ready, [first])
        assert blocked.wait(20)
        start = time.monotonic()
        assert db.read_active_metadata_snapshot() == metadata
        if real_delay:
            time.sleep(180)
        packet(179.999, "s2", value=11)
        packet(180, "s1", value=4)
        service.seal_due(spool, waiting, end + 180.01)
        assert not future.done() and len(list(spool.glob("*.json"))) == 2
        print("PASS: second interval sealed while first DuckDB transaction is blocked", flush=True)
        wall[0] = end + 240
        release.set()
        future.result(timeout=90 if real_delay else 30)
        if real_delay:
            assert time.monotonic() - start >= 239
    db._insert_batches = insert
    # Replay a committed job as after a crash before filesystem acknowledgement.
    first.write_bytes(first_data)
    service.write_ready([first])
    packet(359.9, "s2", value=12)
    packet(360, "s1", value=99)
    # Clock is late by another interval; the two due buckets stay separate.
    service.seal_due(spool, waiting, end + 540)
    group = sorted(spool.glob("*.json"))
    assert len(group) == 3
    copies = {p:p.read_bytes() for p in group}
    sealed = [json.loads(data) for data in (first_data, *copies.values())]
    def fail_after_measurements(con, table, columns, rows, interval=None):
        if table == "packet_events":
            raise OSError("injected failure before commit")
        insert(con, table, columns, rows, interval)
    with patch.object(db, "_insert_batches", side_effect=fail_after_measurements):
        try:
            service.write_ready(group)
        except OSError as exc:
            assert str(exc) == "injected failure before commit"
        else:
            raise AssertionError("expected transaction failure")
    assert all(p.read_bytes() == content for p, content in copies.items())
    with closing(duckdb.connect(database)) as con:
        assert con.execute("SELECT count(*) FROM sensors_data").fetchone() == (3,)
        assert con.execute("SELECT count(*) FROM packet_events").fetchone() == (3,)
    with patch.object(service, "save_interval", wraps=db.save_interval) as save:
        service.write_ready(group)
        assert save.call_count == 1
    # A crash after commit may leave some sealed inputs visible after restart.
    for p, content in copies.items():
        p.write_bytes(content)
    service.write_ready(group)
    labels = [datetime.fromtimestamp(end + delta).isoformat() for delta in (0, 180, 360, 540)]
    expected = [
        [("s1", "extra", 7), ("s1", "value", 2), ("s2", "value", 10)],
        [("s1", "value", 3), ("s2", "value", 11)],
        [("s1", "value", 4), ("s2", "value", 12)],
        [("s1", "value", 99)],
    ]
    expected_packets = [3, 2, 2, 1]
    with closing(duckdb.connect(database)) as con:
        for label, values, count in zip(labels, expected, expected_packets):
            assert con.execute("SELECT LLA,Variable,Value FROM sensors_data WHERE Timestamp=? ORDER BY LLA,Variable", [label]).fetchall() == values
            events = con.execute("SELECT Interval_Timestamp,Packet_Arrival_Time,TimeBucket FROM packet_events WHERE Interval_Timestamp=?", [label]).fetchall()
            assert len(events) == count
            for boundary, arrival, bucket in events:
                assert 0 < (boundary-arrival).total_seconds() <= 180
                assert bucket == int(boundary.strftime("%Y%m%d%H%M"))
            sent = [r for r in cloud["F4D_sensors_data"] if r["Timestamp"] == label]
            assert sorted((r["LLA"], r["Variable"], r["Value"]) for r in sent) == values
            assert len([r for r in cloud["F4D_packet_events"] if r["Interval_Timestamp"] == label]) == count
        for tab, dest in [("sensors_data","F4D_sensors_data"),("packet_events","F4D_packet_events")]:
            ids = [r["row_id"] for r in cloud[dest]]
            assert len(ids) == len(set(ids))
            assert set(ids) == {r[0] for r in con.execute("SELECT row_id FROM "+tab).fetchall()}
        for window in sealed:
            namespace = uuid.UUID(window["id"])
            def expected_id(kind, lla, key):
                return str(uuid.uuid5(namespace, json.dumps([kind, lla, key], separators=(",", ":"))))
            packet_ids = {
                (expected_id("event", lla, event["Packet_Order_In_LLA_Interval"]),
                 datetime.fromisoformat(event["Packet_Arrival_Time"].replace("Z", "+00:00")).astimezone().replace(tzinfo=None))
                for lla, sensor in window["sensors"].items() for event in sensor["packet_events"]
            }
            measurement_ids = {expected_id("value", lla, key)
                               for lla, sensor in window["sensors"].items() for key in sensor["packet"]}
            assert packet_ids == set(con.execute(
                "SELECT row_id,Packet_Arrival_Time FROM packet_events WHERE Interval_Timestamp=?",
                [window["end_local"]]).fetchall())
            assert measurement_ids == {r[0] for r in con.execute(
                "SELECT row_id FROM sensors_data WHERE Timestamp=?", [window["end_local"]]).fetchall()}
    assert not list(spool.glob("*.json"))
    print("PASS: three queued windows in one local transaction, rollback and replay; "
          "all 8 packet events in their original four windows", flush=True)
    # A later metadata refresh may not reclassify a past window, even if
    # the scheduler has not yet detached that window. Force a disk error on seal.
    packet(550, "s1", value=17)
    wall[0] = end + 725
    flash.publish_metadata({})
    with patch.object(service, "persist_window", side_effect=OSError("test disk failure")):
        try:
            service.seal_due(spool, waiting, wall[0])
        except OSError:
            pass
        else:
            raise AssertionError("expected spool failure")
    assert len(waiting) == 1
    service.seal_due(spool, waiting, wall[0])
    retained = json.loads(next(spool.glob("*.json")).read_text())
    assert retained["end_epoch"] == end + 720 and retained["metadata"]["s1"][4] == "exp1"
    assert not waiting
    pending = next(spool.glob("*.json"))
    retained["metadata"] = {}
    pending.write_text(json.dumps(retained), encoding="utf-8")
    original = pending.read_bytes()
    service.write_ready([pending])
    assert not pending.exists() and pending.with_suffix(".json.retained").read_bytes() == original
    print("PASS: exact event IDs and arrival times, measurement IDs, and filtered packet source retained",
          flush=True)
    print("PASS: 4 original interval labels in DuckDB and outgoing payloads, "
          "edge packets, FIFO recovery and duplicate replay; real_delay=", real_delay, flush=True)


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--real-delay", action="store_true")
    with tempfile.TemporaryDirectory() as tmp:
        check(Path(tmp), args.parse_args().real_delay)
