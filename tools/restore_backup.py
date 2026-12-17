"""Turn a backup file into the query that puts it back.

Run:  python tools/restore_backup.py path/to/tunnel-guide-backup-YYYY-MM-DD.json

It writes the query next to the backup, as ….restore.sql. Open that, copy all of it into Supabase's SQL
Editor and run it (supabase/README.md says when). Then delete it: it holds the same reports as the backup.

Never paste the backup itself into a query. It's full of text that other people typed, and the SQL Editor runs
as the database owner, so a report written to look like SQL could run as one. Here the whole file is packed
as base64 (letters, digits, + / =), which can't contain anything but data.
"""
import base64
import json
import pathlib
import sys

TABLES = ("people", "place_owners", "reports", "place_updates", "closures", "place_checks", "place_live", "audit_log")


def query(text: str) -> str:
    backup = json.loads(text)
    if not isinstance(backup, dict) or backup.get("app") != "tunnel-guide" or backup.get("format") != 1 or not all(isinstance(backup.get(t), list) for t in TABLES):
        raise SystemExit("That isn't a Tunnel Guide backup this version can read.")
    packed = base64.b64encode(json.dumps(backup).encode("utf-8")).decode("ascii")
    return f"select * from private.restore_backup(convert_from(decode('{packed}', 'base64'), 'UTF8')::jsonb);\n"


def main(path: str) -> None:
    source = pathlib.Path(path)
    text = source.read_text(encoding="utf-8")
    out = source.with_suffix(".restore.sql")
    out.write_text(query(text), encoding="ascii", newline="\n")
    backup = json.loads(text)
    print(f"Backup from {str(backup['made'])[:10]}: " + ", ".join(f"{len(backup[t])} {t}" for t in TABLES))
    print(f"Wrote {out} ({out.stat().st_size // 1024 + 1} KB). Run it in the SQL Editor, then delete it.")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
