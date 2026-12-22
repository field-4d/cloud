"""
Reads the Energest blocks that the c7u BER prints:

    ENERGEST_JSON_START
    { "ipv6": "...", "cpu": N, "lpm": N, "deep_lpm": N, "radio_tx": N, "radio_rx": N,
      "total_time": N, "period_count": N, "period_time": N }
    ENERGEST_JSON_END

feed(line) returns NOT_ENERGEST for any line outside such a block (the caller then parses it as before), None while
inside a block, and a log string at the block end (the report written, or refused with its reason).
A malformed block is refused and nothing is written.
"""

NOT_ENERGEST = object()
MAX_BLOCK_LINES = 40

_capturing = False
_lines = []


def reset():
    global _capturing, _lines
    _capturing = False
    _lines = []


def feed(line: str, writer=None):
    global _capturing, _lines

    if line == "ENERGEST_JSON_START":
        _capturing = True
        _lines = []
        return None

    if not _capturing:
        return NOT_ENERGEST

    if line == "ENERGEST_JSON_END":
        _capturing = False
        json_str = "\n".join(_lines)
        _lines = []
        from DB.energest_store import validate_energest, write_energest_report
        report, reason = validate_energest(json_str)
        if report is None:
            return f"[ENERGEST] refused, nothing written: {reason}"
        try:
            row_id = (writer or write_energest_report)(report, json_str)
        except Exception as e:
            try:
                from DB.energest_store import pending_count
                kept = f", kept pending ({pending_count()} waiting)"
            except Exception:
                kept = ""
            return f"[ENERGEST] write failed for {report['ipv6']} period {report['period_count']}{kept}: {e}"
        return (f"[ENERGEST] stored {report['ipv6']} period {report['period_count']} "
                f"rx {report['radio_rx']} tx {report['radio_tx']} total {report['total_time']} row {row_id}")

    if line == "JSON_START" or len(_lines) >= MAX_BLOCK_LINES:
        # a lost ENERGEST_JSON_END: drop the partial block, hand the line back to the normal parser
        _capturing = False
        _lines = []
        print("[ENERGEST] refused, nothing written: block not closed")
        return NOT_ENERGEST

    _lines.append(line)
    return None
