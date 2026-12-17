"""Publish the public report summary used by the static site.

This reads public Supabase rows once per run. Writes, votes and per-player
details continue to use the live database; no private account data is copied.
"""

import json
import os
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "reports-snapshot.json"
SUPABASE_URL = "https://gqkkuuvsraimgpctyohy.supabase.co/rest/v1/"
SUPABASE_KEY = "sb_publishable_-iFLiXQ_y4VVKtbeWliMRA_8-XDNErM"
PAGE_SIZE = 1000


def fetch_rows(table: str, columns: str, order: str) -> list[dict]:
    rows = []
    offset = 0
    while True:
        query = urllib.parse.urlencode(
            {"select": columns, "order": order, "limit": PAGE_SIZE, "offset": offset}
        )
        request = urllib.request.Request(
            SUPABASE_URL + table + "?" + query,
            headers={
                "apikey": SUPABASE_KEY,
                "Authorization": "Bearer " + SUPABASE_KEY,
                "Accept": "application/json",
            },
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            page = json.load(response)
        if not isinstance(page, list):
            raise ValueError(f"{table}: expected a JSON array")
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            return rows
        offset += PAGE_SIZE


def main() -> None:
    summary = fetch_rows(
        "report_summary",
        "spid,best_hj,best_min,latest_nick,latest_at,cnt_total,agree,best_flags,cnt_join,cnt_report",
        "spid.asc",
    )
    flags = fetch_rows("report_flags", "spid,nick,created_at", "spid.asc")

    if OUTPUT.exists():
        previous = json.loads(OUTPUT.read_text(encoding="utf-8"))
        if previous.get("summary") and not summary:
            raise ValueError("Refusing to replace a populated snapshot with an empty one")

    payload = {"summary": summary, "flags": flags}
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    if OUTPUT.exists() and OUTPUT.read_text(encoding="utf-8") == body:
        print(f"No change: {len(summary)} summaries, {len(flags)} flags")
        return

    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=ROOT, prefix="reports-snapshot-", suffix=".tmp", delete=False
    ) as file:
        file.write(body)
        temporary = Path(file.name)
    os.replace(temporary, OUTPUT)
    print(f"Updated {OUTPUT.name}: {len(summary)} summaries, {len(flags)} flags, {len(body.encode('utf-8'))} bytes")


if __name__ == "__main__":
    main()
