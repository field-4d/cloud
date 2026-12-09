from copy import deepcopy
from datetime import datetime, timezone
from threading import Lock
from uuid import uuid4


WINDOW_SECONDS = 180
FLASH_MEMORY_LOCK = Lock()
FLASH_MEMORY_BUFFER = {}  # Legacy buffer until the fixed-window collector starts.
_windows = {}
_metadata = None


def next_window_end(epoch):
    return (int(epoch) // WINDOW_SECONDS + 1) * WINDOW_SECONDS


def publish_metadata(metadata):
    """Publish a completed local metadata view. A closed window keeps its old view."""
    global _metadata
    with FLASH_MEMORY_LOCK:
        now = datetime.now(timezone.utc).timestamp()
        _metadata = metadata
        for end, window in _windows.items():
            if end > now:
                window["metadata"] = metadata


def _buffer_for(now):
    if _metadata is None:
        return FLASH_MEMORY_BUFFER
    end = next_window_end(now.timestamp())
    if end not in _windows:
        _windows[end] = {"id": uuid4().hex, "end_epoch": end,
                         "sensors": {}, "metadata": _metadata}
    return _windows[end]["sensors"]


def update_flash_memory(packet: dict) -> None:
    lla = packet.get("ipv6")
    if not lla:
        raise ValueError("Packet must contain 'ipv6'")
    payload = {k: deepcopy(v) for k, v in packet.items() if k != "ipv6"}
    if ("co2_ppm" in payload or "air_velocity" in payload) and "package_number" in payload:
        payload["advanced_package_number"] = payload.pop("package_number")

    # Take the arrival timestamp and select its bucket under the same lock.
    with FLASH_MEMORY_LOCK:
        now = datetime.now(timezone.utc)
        buffer = _buffer_for(now)
        stamp = now.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        if lla not in buffer:
            buffer[lla] = {"packet_count": 0, "last_packet_time": None,
                           "packet": {}, "packet_events": []}
        entry = buffer[lla]
        entry["packet_count"] += 1
        entry["last_packet_time"] = stamp
        entry["packet"].update(payload)
        entry["packet_events"].append({
            "LLA": lla, "Packet_Arrival_Time": stamp,
            "Packet_Order_In_LLA_Interval": entry["packet_count"],
        })


def take_closed_windows(through_epoch):
    with FLASH_MEMORY_LOCK:
        return [_windows.pop(end) for end in sorted(_windows) if end <= through_epoch]


def get_flash_memory() -> dict:
    with FLASH_MEMORY_LOCK:
        return deepcopy(_buffer_for(datetime.now(timezone.utc)))


def clear_flash_memory() -> None:
    with FLASH_MEMORY_LOCK:
        _buffer_for(datetime.now(timezone.utc)).clear()


def pop_flash_memory_snapshot() -> dict:
    with FLASH_MEMORY_LOCK:
        buffer = _buffer_for(datetime.now(timezone.utc))
        snapshot = deepcopy(buffer)
        buffer.clear()
        return snapshot


def restore_flash_memory_snapshot(snapshot: dict) -> None:
    """
    Restore a previously popped snapshot back into the current buffer.
    If the same sensor already has new data in the fresh buffer, merge:
    - packet_count
    - packet_events
    - packet payload (old + current)
    - keep newest last_packet_time
    """
    if not snapshot:
        return

    with FLASH_MEMORY_LOCK:
        buffer = _buffer_for(datetime.now(timezone.utc))
        for ipv6, old_data in snapshot.items():
            if ipv6 not in buffer:
                buffer[ipv6] = deepcopy(old_data)
                continue

            current_data = buffer[ipv6]

            merged_events = old_data.get("packet_events", []) + current_data.get("packet_events", [])
            merged_events.sort(key=lambda x: x.get("Packet_Arrival_Time", ""))

            for idx, event in enumerate(merged_events, start=1):
                event["Packet_Order_In_LLA_Interval"] = idx

            current_data["packet_events"] = merged_events
            current_data["packet_count"] = len(merged_events)

            old_packet = deepcopy(old_data.get("packet", {}))
            current_packet = deepcopy(current_data.get("packet", {}))

            merged_packet = old_packet.copy()
            merged_packet.update(current_packet)
            current_data["packet"] = merged_packet

            current_time = current_data.get("last_packet_time", "") or ""
            old_time = old_data.get("last_packet_time", "") or ""

            if old_time > current_time:
                current_data["last_packet_time"] = old_time
