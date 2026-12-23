---
title: Run it
cascade:
  type: docs
---

You need Node 22 with npm 11 (`npm install -g npm@11.17.0`), git and `redis-server` on your path.

## On your machine

```sh
git clone --recursive https://github.com/DocumentDrivenDX/ux-builder-studio.git
cd ux-builder-studio
npm ci
npm run setup
cp apps/studio/.env.example apps/studio/.env
npm run dev
```

Add `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` to `.env`, open `http://localhost:5173` and sign in. Without a key, the App Expert replays one recorded build.

New to the tools? `./environment-setup.sh` checks your Mac or Ubuntu machine (WSL2 on Windows) and installs what is missing.

## On Databricks, as you

Copy `apps/studio/.env.databricks-like.example`, then sign in with the Databricks CLI and run:

```sh
databricks auth login --profile <your-profile>
npm run dev:databricks --workspace @ux-builder/studio
```

You are who the workspace says, with your groups. The catalog is the workspace's Unity Catalog, read with your token. The App Expert uses the workspace's model serving endpoint. Your apps and their data stay on your machine.

## Deploy as a Databricks App

`npm run deploy:databricks` checks the app's resources (`sql-warehouse`, `postgres` and `model`) and its user authorisation scopes. It then builds, uploads the source and runs `databricks apps deploy`. It fails, naming what is missing, when the app lacks a resource.

The workspace administrator creates the app, its resources and its scopes. `databricks.yml`, at the repository's root, declares them.

{{< diagram name="deploy-pipeline" alt="Steps of the Databricks deploy command in order" caption="What a deploy does, in order." >}}

The full guide is in [docs/getting-started.md](https://github.com/DocumentDrivenDX/ux-builder-studio/blob/main/docs/getting-started.md).
