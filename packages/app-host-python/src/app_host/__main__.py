"""Run an app on Batten's local host: python -m app_host APP.zip --data DIR [--port N]

APP.zip is what scripts/batten-bundle.mjs packs with `worker: false`: a Batten bundle with no
program in it. The first run makes the store and puts in the sample rows; later runs keep it.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
from collections.abc import Sequence
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

import app_engine
from batten.hosting.databricks._preparation import compile_install_statements
from batten.hosting.local import _app_cli
from batten.umf_postgres.local.install_plan import write_install_plan

from .provider import AppEnginePostgres

MEMBERS = {"manifest.json", "application.umf.json", "prepared.json", "app.js", "app.css"}
LIMIT = 4 * 1024 * 1024


def read_bundle(path: Path) -> dict[str, bytes]:
    with ZipFile(path) as archive:
        entries = archive.infolist()
        if len(entries) != len(MEMBERS) or {e.filename for e in entries} != MEMBERS:
            raise ValueError(f"expected a bundle of exactly {', '.join(sorted(MEMBERS))}")
        if sum(e.file_size for e in entries) > LIMIT:
            raise ValueError("the bundle's contents exceed 4 MiB")
        return {name: archive.read(name) for name in MEMBERS}


async def serve(bundle: Path, data: Path, port: int) -> int:
    files = read_bundle(bundle)
    artifact, command, title, extras, grants = _app_cli._prepared(files)
    definition = app_engine.loads(files["application.umf.json"])
    fresh = not (data / "prepared.sha256").is_file()
    with TemporaryDirectory(prefix="app-host-") as name:
        root = Path(name)
        _app_cli._renderer(root, files, title, command)
        plan = root / "postgres-install.json"
        if fresh:
            plan.write_bytes(write_install_plan(command, compile_install_statements(command)))
        args = argparse.Namespace(
            port=port, init=fresh, readmit=False, operation=None, actor=None, profile=None,
            postgres_install=plan if fresh else None,
            postgres_install_sha256=hashlib.sha256(plan.read_bytes()).hexdigest() if fresh else None,
            allow_ungated_network=False, max_request_bytes=None,
        )  # fmt: skip

        def provider(at: Path, prepared: object, *_: object, **__: object) -> AppEnginePostgres:
            return AppEnginePostgres(at, command, definition)

        # Batten's own host, with the engine where it would start its worker.
        with patch.object(_app_cli, "AppWorkerPostgres", provider):
            return await _app_cli._run(args, artifact, command, data, root, extras, {}, grants)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="app_host", description="Run an app on Batten's local host with no Node")
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--port", type=int, default=8830)
    args = parser.parse_args(argv)
    return asyncio.run(serve(args.bundle, args.data.resolve(), args.port))


if __name__ == "__main__":
    raise SystemExit(main())
