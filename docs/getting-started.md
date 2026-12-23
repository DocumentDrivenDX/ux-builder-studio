# Getting started with UX Builder Studio

This guide takes a new Mac or Windows machine to a running copy of UX Builder
Studio, with VS Code and Claude Code. By the end you can change the studio, see
the change live in your browser, check it, and send it as a pull request. Plan
on about an hour the first time; most of it is downloads. Locally the
studio runs as you, on the real Databricks workspace: your identity and
groups, Unity Catalog and the workspace's model.

1. [Before you start](#before-you-start)
2. [Quick setup: one script](#quick-setup-one-script)
3. [Set up a Mac by hand](#set-up-a-mac-by-hand)
4. [Set up Windows by hand (WSL2 with Ubuntu)](#set-up-windows-by-hand-wsl2-with-ubuntu)
5. [VS Code and Claude Code](#vs-code-and-claude-code)
6. [Get the code and run the studio](#get-the-code-and-run-the-studio)
   ([your own Claude or OpenAI key](#optional-your-own-claude-or-openai-key))
7. [See your changes live](#see-your-changes-live)
8. [Working with Claude Code](#working-with-claude-code)
9. [Checks before a pull request](#checks-before-a-pull-request)
10. [Make a pull request](#make-a-pull-request)
11. [Where things are](#where-things-are)
12. [Troubleshooting](#troubleshooting)

## Before you start

| You need | For | How to get it |
| --- | --- | --- |
| A GitHub account | Cloning the repo and opening pull requests | [github.com/signup](https://github.com/signup) |
| Write access to `DocumentDrivenDX/ux-builder-studio` | Pushing branches to the repo | Ask the repo's maintainers. Without it you can still fork the repo and open pull requests from your fork |
| A Claude account with Claude Code | The Claude Code extension in VS Code | Your team's Claude plan |
| Databricks workspace access | Running the studio as yourself: your identity and groups, Unity Catalog, and the workspace's AI model | Ask for access to the dev workspace and the `db-dev-users` group |

You do **not** need an AI provider key: the App Expert uses the Databricks
workspace's model, called as you. You can use your own Claude or OpenAI key
instead; see [Optional: your own Claude or OpenAI key](#optional-your-own-claude-or-openai-key).

**Which machines work:** an Apple silicon Mac (M1 or later), or Windows or
Linux on a 64-bit Intel or AMD processor (Windows through WSL2). UMF's SDK,
which checks every app, has no build for Intel Macs or for Linux on ARM.

## Quick setup: one script

**Copy and paste this** into Terminal on a Mac, or into the Ubuntu window on
Windows (after installing WSL2, step 1 of
[Set up Windows by hand](#set-up-windows-by-hand-wsl2-with-ubuntu)):

```sh
bash -c "$(curl -fsSL https://raw.githubusercontent.com/DocumentDrivenDX/ux-builder-studio/main/environment-setup.sh)"
```

It installs git if you don't have it, asks where to put the repo (press Enter
for `~/Dev/ux-builder-studio`; folders that don't exist yet are created),
clones it, and then carries on with the repo's own copy of the script, below.

`environment-setup.sh`, in the repo's root, does everything in the next three
sections for you. It works on macOS and on Ubuntu (including Ubuntu in WSL2 on
Windows), and it is forgiving: it never stops at the first problem, it asks
before installing or updating anything, it is safe to run again, and it ends
with a summary of anything left to do.

1. **On Windows only, first:** install WSL2 with Ubuntu (step 1 of
   [Set up Windows by hand](#set-up-windows-by-hand-wsl2-with-ubuntu)), and
   run everything below in the Ubuntu window. The script tells you if you run
   it from Windows itself.

2. **Get the repo**, if the copy-and-paste command above didn't already. You
   need git for this; macOS offers to install it the first time you type
   `git`, and on Ubuntu run `sudo apt install -y git`:

   ```sh
   cd ~
   git clone --recurse-submodules https://github.com/DocumentDrivenDX/ux-builder-studio.git
   cd ux-builder-studio
   ```

3. **Run the script:**

   ```sh
   ./environment-setup.sh
   ```

   | Option | What it does |
   | --- | --- |
   | (none) | Checks everything, asks before installing or updating, then sets up the repo |
   | `--check` | Only reports what is installed, out of date or missing; changes nothing |
   | `--yes` | Installs and updates without asking |
   | `--skip-repo` | Sets up the machine only, not the repo |
   | `--dir PATH` | Where to clone the repo, when run from outside it (default `~/Dev/ux-builder-studio`) |

4. **Open a new terminal** (so new tools are on your PATH), go back to the
   repo, and start the studio:

   ```sh
   cd ~/ux-builder-studio
   npm run dev:databricks --workspace @ux-builder/studio
   ```

What the script does, in order (the next three sections are the same steps by
hand):

| Step | macOS | Ubuntu or WSL2 |
| --- | --- | --- |
| Find the system | macOS version and chip; stops on an Intel Mac | Ubuntu version and processor; notices WSL2, and warns if the repo is on the Windows drive |
| Get the repo (when run from outside it) | Installs git if missing, asks for a folder (default `~/Dev/ux-builder-studio`), clones the repo with its submodules, or updates it if it is already there | The same |
| Package manager | Installs Homebrew if missing | apt |
| Base tools | | curl, certificates, build tools, unzip |
| git, Redis, GitHub CLI | Installs if missing; offers to upgrade Homebrew-installed ones that are out of date | Installs if missing |
| Databricks CLI | Homebrew tap; offers upgrades | The official installer |
| VS Code | Installs if missing | Looks for it on Windows; reminds you of the WSL extension |
| Node.js 22, npm 11 | nvm, then Node 22; leaves a newer default Node alone (the repo's `.nvmrc` selects 22 with `nvm use`); offers npm 11 when npm is older | The same |
| uv and Bun | Homebrew | Astral's uv installer and Bun's installer |
| Sign-ins | Checks git's name and email; offers to sign in to GitHub, and to Databricks once `apps/studio/.env.databricks-like` names your profile and the workspace | The same |
| The repo | Fetches the ux-builder and Batten submodules, `npm ci` when needed, `npm run setup`, creates `apps/studio/.env` and `.env.databricks-like` from their examples | The same, plus the test browser's system libraries |

## Set up a Mac by hand

Open **Terminal** (Applications → Utilities → Terminal) and run each step.

1. **Install Homebrew**, the Mac package manager, if you don't have it
   (`brew --version` says whether you do):

   ```sh
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   ```

   At the end it prints two or three commands under "Next steps" that add
   Homebrew to your shell; run them, then close and reopen Terminal.

2. **Install the tools:** git, Redis (the studio starts it for you), uv and Bun
   (they build Batten's local runtime), the GitHub CLI and VS Code:

   ```sh
   brew install git redis gh uv
   brew install oven-sh/bun/bun
   brew tap databricks/tap && brew install databricks
   brew install --cask visual-studio-code
   ```

3. **Install Node.js 22** with nvm, so the version is easy to switch later:

   ```sh
   curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
   ```

   Close and reopen Terminal, then:

   ```sh
   nvm install 22
   nvm alias default 22
   npm install -g npm@11.17.0   # the repo's lock file needs npm 11; Node 22 comes with npm 10
   node --version    # v22.x
   ```

4. **Tell git who you are**, and sign in to GitHub (choose GitHub.com, HTTPS,
   and log in with a web browser):

   ```sh
   git config --global user.name "Your Name"
   git config --global user.email "you@example.com"
   gh auth login
   ```

5. **Sign in to Databricks** (a browser window opens; sign in with your work
   account). Ask your team for the workspace's address; the profile is a name
   you choose:

   ```sh
   databricks auth login --profile <your profile> --host <workspace address>
   ```

Then go to [VS Code and Claude Code](#vs-code-and-claude-code).

## Set up Windows by hand (WSL2 with Ubuntu)

The studio runs on Windows inside **WSL2**, a Linux environment built into
Windows. It does not run on Windows directly: UMF's SDK, which validates every
app, has no Windows build, and Redis has no official Windows version. VS Code
and your browser stay on Windows and reach into WSL2 seamlessly.

1. **Install WSL2 with Ubuntu.** Open **PowerShell as Administrator** (Start,
   type PowerShell, right-click, Run as administrator):

   ```powershell
   wsl --install
   ```

   Restart Windows when asked. Ubuntu opens on its own after the restart (or
   open **Ubuntu** from the Start menu) and asks for a Linux user name and
   password; pick any, and remember the password.

2. **Install the tools inside Ubuntu.** In the Ubuntu window:

   ```sh
   sudo apt update
   sudo apt install -y git redis-server gh build-essential curl unzip
   curl -LsSf https://astral.sh/uv/install.sh | sh
   curl -fsSL https://bun.sh/install | bash
   ```

3. **Install Node.js 22** with nvm:

   ```sh
   curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
   ```

   Close and reopen Ubuntu, then:

   ```sh
   nvm install 22
   nvm alias default 22
   npm install -g npm@11.17.0   # the repo's lock file needs npm 11; Node 22 comes with npm 10
   node --version    # v22.x
   ```

4. **Tell git who you are**, and sign in to GitHub (choose GitHub.com, HTTPS,
   and log in with a web browser):

   ```sh
   git config --global user.name "Your Name"
   git config --global user.email "you@example.com"
   gh auth login
   ```

5. **Install VS Code on Windows** from
   [code.visualstudio.com](https://code.visualstudio.com/), then add Microsoft's
   **WSL** extension in VS Code (Extensions view, search "WSL").

6. **Install the Databricks CLI** inside Ubuntu and sign in (it prints a link;
   open it in your Windows browser and sign in with your work account). Ask
   your team for the workspace's address; the profile is a name you choose:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/databricks/setup-cli/main/install.sh | sudo sh
   databricks auth login --profile <your profile> --host <workspace address>
   ```

From here on, **run every command in the Ubuntu window**, and keep the code in
your Linux home folder (`~`), not under `/mnt/c`: it is many times faster.

## VS Code and Claude Code

1. Open VS Code. On Windows, open it from Ubuntu instead, so it works inside
   WSL2: after you clone the repo (next section), `cd` into it and run `code .`.
   The bottom-left corner then says **WSL: Ubuntu**.
2. Open the Extensions view (the four squares on the left), search
   **Claude Code**, and install the extension published by **Anthropic**. On
   Windows, install it while connected to WSL ("Install in WSL: Ubuntu").
3. Open Claude Code from its icon in the side bar and sign in with your Claude
   account when it asks.
4. Recommended extensions, all optional: **ESLint**, **Prettier** and
   **GitHub Pull Requests**.

VS Code's built-in terminal (Terminal → New Terminal) is the same as your
Terminal or Ubuntu window, already in the repo folder; use it for the commands
below.

## Get the code and run the studio

1. **Clone the repo**, with its `vendor/ux-builder` and `vendor/batten` submodules:

   ```sh
   cd ~
   gh repo clone DocumentDrivenDX/ux-builder-studio -- --recurse-submodules
   cd ux-builder-studio
   code .
   ```

2. **Install and set up** (the first `setup` takes several minutes: it applies
   the studio's patches to ux-builder, builds its tokens and widgets, downloads
   UMF's SDK for your machine and installs the browser the tests use):

   ```sh
   npm ci
   npm run setup
   ```

   On Windows (Ubuntu) only, add the browser's system libraries once:

   ```sh
   npx playwright install-deps chromium
   ```

3. **Your settings file.** Copy the example, then fill in its three `<...>`:
   your Databricks profile, the workspace's address and the id of its SQL
   warehouse. Your team knows the last two. The studio stops and names what is
   missing:

   ```sh
   cp apps/studio/.env.databricks-like.example apps/studio/.env.databricks-like
   ```

   Git ignores it: keep the workspace's address and ids there, never in a file
   of the repo, which is public. Your Databricks sign-in stays in the Databricks
   CLI.

4. **Start the studio:**

   ```sh
   npm run dev:databricks --workspace @ux-builder/studio
   ```

   When it prints `UX Builder Studio: http://localhost:5173`, open that address
   in your browser (on Windows, your normal Windows browser works).

   There is no sign-in page: you are who your Databricks sign-in says, with
   your workspace groups, exactly as in the deployed studio. **Data catalog**
   shows the workspace's Unity Catalog, read as you, so you see only what you
   may read. The App Expert uses the workspace's model; each turn is billed to
   the workspace, as it is in the deployed studio.

5. **Try it.** Ask the App Expert for an app, or start one with **New app**.
   Stop the studio with `Ctrl+C` in the terminal.

Without Databricks access, `npm run dev` runs the studio as one local owner,
with no data catalog, and an assistant that can only replay a recorded build.

Your apps, versions and their data live in `apps/studio/.data` on your
machine, never in the deployed studio. Delete that folder to start from an
empty studio. Apps move between your studio and the deployed one with
`npm run app:export` and `npm run app:build` (see
[apps-as-configuration.md](apps-as-configuration.md)).

Testing an app's roles is different from who you are in the studio: an app's
preview lets you try it as each of its own sample people (a team member, a
project lead), because that is how you check its rules before releasing it.

### Optional: your own Claude or OpenAI key

Use your own key when you have no Databricks access, or want the App Expert on
a model of your choice. Calls are billed to your own account.

1. **Get a key:** for Claude, in the [Claude Console](https://console.anthropic.com/)
   under API keys; for OpenAI, on the [OpenAI platform](https://platform.openai.com/)
   under API keys.

2. **Put it in `apps/studio/.env`.** The setup script creates this file; if
   it isn't there, copy the example first:

   ```sh
   cp apps/studio/.env.example apps/studio/.env
   ```

   Open `apps/studio/.env` in VS Code, remove the `#` in front of the line for
   your key, and paste the key after the `=`:

   ```sh
   ANTHROPIC_API_KEY=sk-ant-...        # Claude
   # or
   OPENAI_API_KEY=sk-...               # OpenAI
   ```

   With a Claude key the studio uses `anthropic:claude-opus-5-5`, with an
   OpenAI key `openai:gpt-4.1`. To choose another model, also set, for
   example, `STUDIO_MODEL=anthropic:claude-sonnet-5-5`.

3. **Start the studio with your key:**

   | You start | The App Expert uses |
   | --- | --- |
   | `npm run dev` | Your key, from `apps/studio/.env` (the studio runs as one local owner, with no data catalog) |
   | `npm run dev:databricks` | The Databricks workspace's model, unless `apps/studio/.env.databricks-like` says otherwise: set `STUDIO_MODEL=anthropic:claude-opus-5-5` (or your OpenAI model) there to use your key while staying signed in to Databricks as you |

4. **Check it:** the App Expert panel shows the model it uses under its
   name, for example `anthropic:claude-opus-5-5`. If the key is wrong or
   has no credit, the panel says so.

   The gear at the top of the panel opens the App Expert's settings: how it
   works with you (plan first, build straight away, or interview you first),
   how thorough it is, whether it keeps going until it's done, and which
   model it uses for you. Admins can add more models there, each with its
   own API key; keys added there are kept in the studio's secret store, not
   in `.env`.

The key is a secret. `apps/studio/.env` is ignored by git, so it is never
committed; don't paste keys into chats, pull requests or screenshots. Restart
the studio after changing `.env`.

## See your changes live

| You change | Where | What happens |
| --- | --- | --- |
| The studio's screens and panels | `apps/studio/src` | The browser updates as you save |
| How apps render (regions, tables, the week grid) | `packages/app-runtime/src` | The browser updates as you save |
| App definitions: vocabularies, validation, operations, the engine | `packages/app-definition` | The browser updates; restart the studio for the server side (`Ctrl+C`, then `npm run dev`) |
| The studio's server: API, releases, the App Expert's knowledge | `apps/studio/server` | Restart the studio; for the App Expert, also start a new chat |
| ux-builder widgets and themes | `vendor/ux-builder` | Run `npm run setup` to rebuild, then restart. Keep the change as a patch in `patches/` (see the README) |
| A new button or field the App Expert should be able to use | `apps/studio/src` | Run `npm run oui --workspace @ux-builder/studio` to regenerate the assistant's manifest |

To work on how apps render without the studio, the renderer has its own page:

```sh
npx vite --config packages/app-runtime/dev/vite.config.ts --port 5199
```

Open `http://localhost:5199`, or `http://localhost:5199/?app=timesheets` for
Timesheets, with a person picker and light and dark.

One rule for every change: **apps are configuration, never code.** Anything an
app needs that the studio can't express goes into the studio, for every app;
nothing app-specific goes into `packages/` or the server. See
[apps-as-configuration.md](apps-as-configuration.md).

## Working with Claude Code

Open the repo folder in VS Code and open Claude Code. It reads the code, runs
commands in your terminal, and shows each change as a diff for you to accept.

- **Start with the goal and how to check it,** for example: "In the week grid,
  pressing Tab in the last cell of a row should move to the next row. Show me
  where that's handled, make the change, and run the tests."
- **Ask it to explain first** when you're new to an area: "How does a release
  migrate live data? Point me at the files."
- **Ask it to run the checks** before you open a pull request: "Run npm run
  check and the scripted end-to-end test, and fix anything that fails."
- **Review every diff.** You are the author of what you push.
- **Keep secrets out.** Don't paste keys or tokens into the chat, and don't let
  it commit `apps/studio/.env`.

## Checks before a pull request

From the repo folder:

```sh
npm run check                                            # type check, all tests, the assistant's manifest (a few minutes)
cd apps/studio && node scripts/user-test.mjs --scripted  # the end-to-end walkthrough in a browser (about 5 minutes)
cd ../..
```

The walkthrough starts its own studio on other ports (5273 and up), so it runs
beside yours. It never touches Databricks: it uses a made-up organisation and
a recorded assistant, so it gives the same result every time. It builds an
app, uses it as each of the app's people, publishes it and more, and writes
screenshots and a report to `_scratch/studio-user-test/<date>/`. It should end
with every step passed.

## Make a pull request

1. **Start a branch** from an up-to-date `main`:

   ```sh
   git switch main && git pull
   git switch -c your-name/short-description
   ```

2. **Commit** with a message that says what changed and why:

   ```sh
   git add -A
   git status                 # check nothing unexpected is staged
   git commit -m "Week grid: Tab from the last cell moves to the next row"
   ```

3. **Push and open the pull request:**

   ```sh
   git push -u origin HEAD
   gh pr create --fill
   ```

   In the description, say what you changed, how you checked it (the commands
   above), and add a screenshot for anything visible. Without write access,
   `gh pr create` offers to fork the repo and opens the pull request from your
   fork.

4. **Checks run on every pull request** (GitHub Actions, the "Checks"
   workflow): the type check, all tests, and the end-to-end walkthrough, whose
   screenshots are attached to the run. A pull request should merge only when
   they pass.

5. **After merge,** the "Deploy" workflow deploys `main` to the studio on
   Databricks once the checks pass on `main`, signed in as a deploy service
   principal. Until its credentials are added to the repository's Actions
   secrets, it skips and says so, and a maintainer deploys by hand.

## Where things are

| Path | What |
| --- | --- |
| `apps/studio/src` | The studio's UI |
| `apps/studio/server` | The studio's server: API, apps and versions, releases, the App Expert |
| `apps/studio/test` | Unit and integration tests (`npm run check`) |
| `apps/studio/scripts` | Dev, setup, deploy, the end-to-end walkthrough, building and exporting apps |
| `apps/studio/deploy` | The Databricks App's settings, and the host profiles |
| `packages/app-definition` | App definitions: the vocabularies, validation, expressions, operations, the engine, connections, checks |
| `packages/app-runtime` | Renders an app with ux-builder's widgets |
| `examples/apps` | Apps made with the studio, as their UMF documents (no code), such as Timesheets |
| `vendor/ux-builder` | ux-builder, as a git submodule; the studio's changes to it are in `patches/` |
| `vendor/batten` | Batten, as a git submodule: its service inventory and UMF vocabularies, which the studio reads |
| `docs` | How the studio works, and how it fits with Batten |

## Troubleshooting

| You see | Do this |
| --- | --- |
| `UMF ... has no SDK build for win32` | You are running on Windows directly. Run everything inside Ubuntu (WSL2), with the code in your Linux home folder |
| `Redis did not start` | Install Redis (Mac: `brew install redis`; Ubuntu: `sudo apt install redis-server`), or set `REDIS_PORT` in `apps/studio/.env` to a Redis that is already running. Never use port 6399 |
| `Port ... is in use` | Another copy of the studio is running. Stop it with `Ctrl+C`, or change `STUDIO_WEB_PORT` and `STUDIO_API_PORT` in `apps/studio/.env` |
| `vendor/ux-builder` or `vendor/batten` is empty, or setup fails on a patch | Run `git submodule update --init --recursive`, then `npm run setup` again |
| `node: command not found`, or Node older than 22 | Open a new terminal, then `nvm use 22` |
| `npm ci` says `package.json` and the lock file are not in sync | npm is older than 11 (`npm --version`): `npm install -g npm@11.17.0`, then `npm ci` again |
| Reading a website's brand says no browser could start (Ubuntu 23.10 and newer) | The browser runs in its own sandbox, which Ubuntu stops by default: `sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0` (until the next restart) |
| The end-to-end walkthrough fails to start a browser (Ubuntu) | Run `npx playwright install-deps chromium` |
| The App Expert says it is a scripted builder | No model is set up: use `npm run dev:databricks`, or add your own key to `apps/studio/.env` ([your own key](#optional-your-own-claude-or-openai-key)) and restart |
| The App Expert says the key was rejected, or the account has no credit | Check the key in `apps/studio/.env` (no spaces or quotes around it), and its account's billing; then restart the studio |
| `Set DATABRICKS_CONFIG_PROFILE ...` | Fill in `apps/studio/.env.databricks-like` ([your settings file](#get-the-code-and-run-the-studio)) |
| `You are not signed in to Databricks profile ...` | Run the `databricks auth login` command it gives, then start the studio again |
| Data catalog says nothing is there for you | Your Databricks account has no read access to those catalogs; ask for it in the workspace |
| A page is blank after pulling new changes | Stop the studio, run `npm ci && npm run setup`, start it again, and reload the page |
| `databricks auth token` errors with "refresh token is invalid" | Sign in again: `databricks auth login --profile <your profile>` |
| You want a real PostgreSQL 18 locally instead of the embedded database | Install Docker Desktop, uncomment `DATABASE_URL` in `apps/studio/.env.databricks-like`; the studio starts the database for you |
