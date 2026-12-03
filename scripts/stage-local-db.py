#!/usr/bin/env python3
"""Stage one browser-local Db export with a privileged psql connection.

No table is promoted to the application's production read path.
"""

import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("file", type=Path, help="JSON downloaded by export-local-db.js")
    parser.add_argument("--username", required=True, help="owner of this browser export")
    args = parser.parse_args()
    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        parser.error("DATABASE_URL is required")
    data = json.loads(args.file.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or any(not isinstance(data.get(k), list)
                                         for k in ("sources", "imports", "importErrors", "audit")):
        parser.error("file is not a browser-local Db export")
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    tag = "gl_" + secrets.token_hex(12)
    while f"${tag}$" in payload:
        tag = "gl_" + secrets.token_hex(12)
    username = args.username.replace("'", "''")
    sql = f"select public._gl_stage_local_export('{username}', ${tag}${payload}${tag}$::jsonb);\n"
    result = subprocess.run(
        ["psql", "-X", "-v", "ON_ERROR_STOP=1", "--dbname", db_url],
        input=sql, text=True, capture_output=True, check=False,
    )
    if result.returncode:
        print("Staging failed; PostgreSQL rolled back this statement. Check database logs.", file=sys.stderr)
        return result.returncode
    print(result.stdout.strip())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
