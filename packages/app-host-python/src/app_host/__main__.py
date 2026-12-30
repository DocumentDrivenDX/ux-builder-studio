"""Run an app on Batten's local host: python -m app_host APP.zip --data DIR [--port N]

APP.zip is what scripts/batten-bundle.mjs packs with `worker: false`: a Batten bundle with no
program in it. The first run makes the store and puts in the sample rows; later runs keep it.
A changed app is refused until it's started once with --update, which keeps the rows or, when
Batten can't carry the change out, says why and leaves the store as it was.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections.abc import Sequence
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from batten.hosting.databricks._preparation import compile_install_statements
from batten.hosting.local.engine import main as batten_host
from batten.umf_postgres.local.install_plan import write_install_plan
from batten.umf_postgres.local.prepared import PreparedCommand

from .provider import DefinitionEngine


def approval(how: str, bundle: Path, plan: Path) -> list[str]:
    """What Batten asks for before it makes or updates a store: the release's digest and the tables' SQL."""
    with ZipFile(bundle) as archive:
        digest = hashlib.sha256(archive.read("manifest.json")).hexdigest()
        command = PreparedCommand(digest, json.loads(archive.read("prepared.json")))
    raw = write_install_plan(command, compile_install_statements(command))
    plan.write_bytes(raw)
    return [how, "--prepared-sha256", digest, "--postgres-install", str(plan), "--postgres-install-sha256", hashlib.sha256(raw).hexdigest()]


def main(argv: Sequence[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="app_host", description="Run an app on Batten's local host with no Node")
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--port", type=int, default=8830)
    parser.add_argument("--update", action="store_true", help="move the store to this build of the app, and keep its rows")
    args = parser.parse_args(argv)
    data = args.data.resolve()
    with TemporaryDirectory(prefix="app-host-") as root:
        how = "--readmit" if args.update else "--init"
        kept = (data / "prepared.sha256").is_file()
        if args.update and not kept:
            parser.error(f"there is no store to update at {data}")
        approved = [] if kept and not args.update else approval(how, args.bundle, Path(root) / "postgres-install.json")
        sys.argv = ["batten", "run", str(args.bundle), "--data", str(data), "--port", str(args.port), *approved]
        batten_host(DefinitionEngine)


if __name__ == "__main__":
    main()
