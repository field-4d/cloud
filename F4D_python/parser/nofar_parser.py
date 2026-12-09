"""
Reads Nofar's metrics blocks that the BER prints:

    NOFAR_JSON_START
    { "ipv6": "...", "period_count": N, "part": 0..3, "parts": 4, "from": N, "count": N, <metrics> }
    NOFAR_JSON_END

feed(line) returns NOT_NOFAR for any line outside such a block, None while inside one,
and a log string when the block ends (stored, or refused with the reason).
"""

NOT_NOFAR = object()
MAX_BLOCK_LINES = 40

_capturing = False
_lines = []


def reset():
    global _capturing, _lines
    _capturing = False
    _lines = []


def feed(line: str, writer=None):
    global _capturing, _lines

    if line == "NOFAR_JSON_START":
        _capturing = True
        _lines = []
        return None

    if not _capturing:
        return NOT_NOFAR

    if line == "NOFAR_JSON_END":
        json_str = "\n".join(_lines)
        reset()
        from DB.nofar_store import validate_nofar, write_nofar_report
        report, reason = validate_nofar(json_str)
        if report is None:
            return f"[NOFAR] refused, nothing written: {reason}"
        who = f"{report['ipv6']} period {report['period_count']} part {report['part'] + 1}/{report['parts']}"
        try:
            (writer or write_nofar_report)(report, json_str)
        except Exception as e:
            return f"[NOFAR] write failed for {who}, kept for the next write: {e}"
        return f"[NOFAR] stored {who}"

    if line in ("JSON_START", "ENERGEST_JSON_START") or len(_lines) >= MAX_BLOCK_LINES:
        # NOFAR_JSON_END was lost: drop this block and let the line be parsed as usual
        reset()
        print("[NOFAR] refused, nothing written: block not closed")
        return NOT_NOFAR

    _lines.append(line)
    return None
