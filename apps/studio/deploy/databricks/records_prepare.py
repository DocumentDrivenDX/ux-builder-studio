"""Stage the studio's records host for its Databricks App, with Batten's own tools.

    python records_prepare.py BATTEN RECORDS ROSTER RESOURCE LAKEBASE

Run by apps/studio/scripts/databricks-records.mjs with Batten's Python (the runtime
`npm run batten:local -- --setup` builds under vendor/batten/.cache), never in the App.
RECORDS holds studio.records.bab and deployment/ (the hosted worker and renderer). This:

1. builds Batten's three wheels into RECORDS/wheels under one fresh version, with the
   lines of the App's requirements.txt (Batten's scripts/workspace_host_build.py);
2. writes the reviewed deployment documents into RECORDS/deployment for the roster
   (ROSTER, an identities file), the PostgreSQL resource id (RESOURCE) and the App's
   Lakebase endpoint (LAKEBASE: JSON endpoint, host, database), as Batten's
   scripts/prepare_databricks_app.py does, pinning the wheels' version as installed.

It prints JSON: the environment's SHA-256 (BATTEN_ENVIRONMENT_SHA256) and the
requirements lines. Nothing here calls the workspace."""

from __future__ import annotations

import json
import sys
import tomllib
from pathlib import Path


def main() -> None:
    batten, records, roster, resource, lakebase = sys.argv[1:6]
    root = Path(batten).resolve()
    sys.path.insert(0, str(root / "scripts"))
    from batten.hosting.databricks import _deployment
    from batten.hosting.databricks._relational import data_binding
    from prepare_databricks_app import prepare
    from workspace_host_build import build_wheels

    folder = Path(records).resolve()
    _, stamp, lines = build_wheels(folder)
    # The App installs these wheels at `stamp`; the documents pin what it will have installed.
    ours = {
        tomllib.loads((root / "packages" / p / "pyproject.toml").read_text())["project"]["name"]
        for p in ("batten", "batten-storage", "batten-local")
    }
    original = _deployment.version
    setattr(_deployment, "version", lambda name: stamp if name in ours else original(name))
    digest = prepare(
        folder / "studio.records.bab",
        folder / "deployment",
        Path(roster),
        resource,
        None,
        None,
        data_binding("batten.lakebase.prepared-worker", json.loads(lakebase)),
    )
    print(json.dumps({"environment_sha256": digest, "requirements": lines}))


if __name__ == "__main__":
    main()
