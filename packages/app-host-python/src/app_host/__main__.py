"""Run an app on Batten's local host: python -m app_host APP.zip --data DIR [--port N]

APP.zip is what scripts/batten-bundle.mjs packs with `worker: false`: a Batten bundle with no
program in it. The first run makes the store and puts in the sample rows; later runs keep it.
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


def approval(bundle: Path, plan: Path) -> list[str]:
    """What Batten asks for before it makes a store: the release's digest and the tables' SQL."""
    with ZipFile(bundle) as archive:
        digest = hashlib.sha256(archive.read("manifest.json")).hexdigest()
        command = PreparedCommand(digest, json.loads(archive.read("prepared.json")))
    raw = write_install_plan(command, compile_install_statements(command))
    plan.write_bytes(raw)
    return ["--init", "--prepared-sha256", digest, "--postgres-install", str(plan), "--postgres-install-sha256", hashlib.sha256(raw).hexdigest()]


def main(argv: Sequence[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="app_host", description="Run an app on Batten's local host with no Node")
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--port", type=int, default=8830)
    args = parser.parse_args(argv)
    data = args.data.resolve()
    with TemporaryDirectory(prefix="app-host-") as root:
        first = [] if (data / "prepared.sha256").is_file() else approval(args.bundle, Path(root) / "postgres-install.json")
        sys.argv = ["batten", "run", str(args.bundle), "--data", str(data), "--port", str(args.port), *first]
        batten_host(DefinitionEngine)


if __name__ == "__main__":
    main()
