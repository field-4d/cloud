from collections import deque
from datetime import datetime
import json
import os
from pathlib import Path
from threading import Event, Thread
import time

from DB import run_sync
from DB.duckdb_client import prepare_closed_window, read_active_metadata_snapshot, save_interval
from DB.flash_memory import next_window_end, publish_metadata, take_closed_windows
from services.device_service import send_device_heartbeat
from services.device_state import update_stream_state, is_live
from services.last_package_cache import pop_last_package_cache_snapshot
from services.metadata_service import sync_metadata_for_interval
from sync.ApiSync_client import enqueue_last_package_batch


SPOOL = Path(os.environ.get("F4D_WINDOW_SPOOL", "/home/pi/.local/state/f4d-3min-windows"))
_ready = Event()


def _sync_directory(path):
    if os.name != "posix":
        return
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def persist_window(directory, window):
    """Publish a complete file atomically. A retry uses the same filename and row IDs."""
    end = window["end_epoch"]
    target = directory / f"{end:012d}-{window['id']}.json"
    if not target.exists():
        record = dict(window)
        record["end_local"] = datetime.fromtimestamp(end).isoformat()
        record["metadata"] = {lla: window["metadata"][lla] for lla in window["sensors"]
                              if lla in window["metadata"]}
        tmp = target.with_suffix(".tmp")
        with tmp.open("w", encoding="utf-8") as file:
            json.dump(record, file, separators=(",", ":"))
            file.flush()
            os.fsync(file.fileno())
        os.replace(tmp, target)
    _sync_directory(directory)
    return target


def seal_due(directory, waiting, now):
    # A late scheduler drains each distinct arrival bucket in chronological order.
    waiting.extend(take_closed_windows(now))
    while waiting:
        window = waiting[0]
        path = persist_window(directory, window)
        waiting.popleft()
        end = window["end_epoch"]
        print(f"[WINDOW SEALED] end={datetime.fromtimestamp(end).isoformat()} "
              f"sensors={len(window['sensors'])} seconds_after_boundary={time.time()-end:.3f} "
              f"file={path.name}", flush=True)
        _ready.set()


def _clock_worker():
    waiting = deque()
    deadline = next_window_end(time.time())
    while True:
        time.sleep(max(0, min(1, deadline - time.time())))
        now = time.time()
        if now < deadline:
            continue
        try:
            seal_due(SPOOL, waiting, now)
        except Exception as exc:
            print(f"[WINDOW SPOOL ERROR] retained_in_ram={len(waiting)} {exc}", flush=True)
            deadline = now + 2
        else:
            deadline = next_window_end(now)


def _control_once():
    state_result = None

    try:
        print("[DEVICE] Sending heartbeat...")

        heartbeat = send_device_heartbeat()
        stream = heartbeat.get("stream") or {}

        print(
            "[DEVICE] Heartbeat OK | "
            f"active={stream.get('active')} | "
            f"open_until={stream.get('open_until')} | "
            f"remaining_seconds={stream.get('remaining_seconds')}"
        )

        state_result = update_stream_state(stream)

        if state_result["old_mode"] != state_result["new_mode"]:
            print(
                "[DEVICE STATE] "
                f"{state_result['old_mode']} -> {state_result['new_mode']}"
            )
        else:
            print(
                "[DEVICE STATE] "
                f"Mode remains {state_result['new_mode']}"
            )

    except Exception as exc:
        print(f"[DEVICE] Heartbeat failed: {exc}")

    # Flush the NORMAL Last_Package cache when:
    # 1. the device is currently in NORMAL mode, or
    # 2. this heartbeat just changed the device from NORMAL -> LIVE.
    transitioned_normal_to_live = (
        state_result is not None
        and state_result["old_mode"] == "NORMAL"
        and state_result["new_mode"] == "LIVE"
    )

    should_flush_last_package_cache = (
        not is_live()
        or transitioned_normal_to_live
    )

    if should_flush_last_package_cache:
        last_package_batch = pop_last_package_cache_snapshot()

        if last_package_batch:
            queued = enqueue_last_package_batch(last_package_batch)

            if queued:
                print(
                    f"[Last-Package Batch] Queued "
                    f"{len(last_package_batch)} sensors for upload"
                )
            else:
                print(
                    f"[Last-Package Batch] Failed to queue "
                    f"{len(last_package_batch)} sensors"
                )
        else:
            print(
                "[Last-Package Batch] Cache empty. Nothing to send."
            )


def _refresh():
    result = sync_metadata_for_interval()
    print(f"[WINDOW METADATA] {result.get('status')} "
          f"remote_ok={(result.get('result') or {}).get('request_ok')}", flush=True)
    publish_metadata(read_active_metadata_snapshot())


def _control_worker():
    try:
        _refresh()
    except Exception as exc:
        print(f"[WINDOW CONTROL ERROR] initial refresh: {exc}", flush=True)
    while True:
        end = next_window_end(time.time())
        while time.time() < end:
            time.sleep(min(1, max(0, end-time.time())))
        try:
            _control_once()
            _refresh()
        except Exception as exc:
            print(f"[WINDOW CONTROL ERROR] {exc}", flush=True)


def write_ready(paths):
    started = time.monotonic()
    windows = []
    measurements = []
    events = []
    experiments = set()
    for path in paths:
        try:
            with path.open(encoding="utf-8") as file:
                window = json.load(file)
            end = datetime.fromisoformat(window["end_local"])
            sensor_rows, packet_rows, counts = prepare_closed_window(window)
            sealed_events = sum(len(entry["packet_events"]) for entry in window["sensors"].values())
            counts["sealed_packet_events"] = sealed_events
            if len(packet_rows) != sealed_events:
                counts["status"] = "retained_for_reconciliation"
            recorded = {row[4] for row in window["metadata"].values() if row[4]}
        except Exception:
            if not windows:
                raise
            # Commit the valid FIFO prefix. The failing file becomes the head
            # on the next pass and stays on disk until it can be processed.
            break
        measurements.extend(sensor_rows)
        events.extend(packet_rows)
        experiments.update(recorded)
        windows.append((path, end, window["end_epoch"], counts))

    # Rows already carry the original timestamp, bucket and deterministic ID.
    # The argument to save_interval labels its diagnostic timers only.
    save_interval((measurements, events, {}), windows[0][1])
    elapsed = time.monotonic() - started
    for path, end, epoch, counts in windows:
        if counts["status"] == "retained_for_reconciliation":
            retained = path.with_suffix(".json.retained")
            path.replace(retained)
            print(f"[WINDOW RETAINED] end={end.isoformat()} file={retained.name} "
                  f"sealed={counts['sealed_packet_events']} prepared={counts['packet_event_rows_inserted']}",
                  flush=True)
        else:
            path.unlink()
        print(f"[WINDOW SAVED] end={end.isoformat()} group_seconds={elapsed:.3f} "
              f"lag_seconds={time.time()-epoch:.1f} {counts}", flush=True)
    _sync_directory(windows[0][0].parent)
    print(f"[LOCAL BATCH] windows={len(windows)} seconds={elapsed:.3f} "
          f"measurements={len(measurements)} events={len(events)}", flush=True)

    # Keep the installed incremental upload protocol. Only committed rows are visible.
    try:
        result = run_sync(table="both", read_only=False)
        active = set(result.get("experiments_found", ()))
        status = result.get("status")
        for name in sorted(experiments - active):
            manual = run_sync(table="both", exp_name=name, read_only=False)
            if manual.get("status") != "ok":
                status = "partial_error"
        for _, end, epoch, counts in windows:
            print(f"[WINDOW BQ] end={end.isoformat()} status={status} local_status={counts['status']} "
                  f"lag_seconds={time.time()-epoch:.1f}", flush=True)
    except Exception as exc:
        print(f"[BQ SYNC ERROR] end={end.isoformat()} {exc}", flush=True)


def _writer_worker():
    while True:
        _ready.clear()
        try:
            files = sorted(SPOOL.glob("*.json"))
            if files:
                print(f"[WINDOW QUEUE] waiting={len(files)} oldest={files[0].name}", flush=True)
                write_ready(files[:3])
                continue
        except Exception as exc:
            print(f"[WINDOW WRITE ERROR] retrying oldest: {exc}", flush=True)
            time.sleep(5)
            continue
        _ready.wait(2)


def start_flush_thread():
    SPOOL.mkdir(parents=True, exist_ok=True)
    # Seed from the last local view; network refresh runs beside serial collection.
    publish_metadata(read_active_metadata_snapshot())
    clock = Thread(target=_clock_worker, daemon=True, name="window-clock")
    clock.start()
    Thread(target=_writer_worker, daemon=True, name="window-writer").start()
    Thread(target=_control_worker, daemon=True, name="window-device-control").start()
    print(f"[WINDOW CLOCK] interval_seconds=180 spool={SPOOL}", flush=True)
    return clock
