# Getting started with UX Builder Studio

This guide takes a new Mac or Windows machine to a running copy of UX Builder
Studio, with VS Code and Claude Code. By the end you can change the studio, see
the change live in your browser, check it, and send it as a pull request. Plan
on about an hour the first time; most of it is downloads.

1. [Before you start](#before-you-start)
2. [Set up a Mac](#set-up-a-mac)
3. [Set up Windows (WSL2 with Ubuntu)](#set-up-windows-wsl2-with-ubuntu)
4. [VS Code and Claude Code](#vs-code-and-claude-code)
5. [Get the code and run the studio](#get-the-code-and-run-the-studio)
6. [See your changes live](#see-your-changes-live)
7. [Working with Claude Code](#working-with-claude-code)
8. [Checks before a pull request](#checks-before-a-pull-request)
9. [Make a pull request](#make-a-pull-request)
10. [Optional: run as close to Databricks as a laptop allows](#optional-run-as-close-to-databricks-as-a-laptop-allows)
11. [Where things are](#where-things-are)
12. [Troubleshooting](#troubleshooting)

## Before you start

| You need | For | How to get it |
| --- | --- | --- |
| A GitHub account | Cloning the repo and opening pull requests | [github.com/signup](https://github.com/signup) |
| Write access to `DocumentDrivenDX/ux-builder-studio` | Pushing branches to the repo | Ask the repo's maintainers. Without it you can still fork the repo and open pull requests from your fork |
| A Claude account with Claude Code | The Claude Code extension in VS Code | Your team's Claude plan |
| Databricks workspace access (optional) | Running the studio against the workspace's AI model, and opening the deployed studio | Ask for access to the dev workspace and the `db-dev-users` group |

You do **not** need an AI provider key. Without one, the studio's assistant is
a recorded "scripted" builder, which is what the tests use.

## Set up a Mac

Open **Terminal** (Applications → Utilities → Terminal) and run each step.

1. **Install Homebrew**, the Mac package manager, if you don't have it
   (`brew --version` says whether you do):

   ```sh
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   ```

   At the end it prints two or three commands under "Next steps" that add
   Homebrew to your shell; run them, then close and reopen Terminal.

2. **Install the tools:** git, Redis (the studio starts it for you), the GitHub
   CLI and VS Code:

   ```sh
   brew install git redis gh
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
   node --version    # v22.x
   ```

4. **Tell git who you are**, and sign in to GitHub (choose GitHub.com, HTTPS,
   and log in with a web browser):

   ```sh
   git config --global user.name "Your Name"
   git config --global user.email "you@example.com"
   gh auth login
   ```

5. Optional, for [running as close to Databricks as a laptop allows](#optional-run-as-close-to-databricks-as-a-laptop-allows):

   ```sh
   brew install --cask docker
   brew tap databricks/tap && brew install databricks
   ```

Then go to [VS Code and Claude Code](#vs-code-and-claude-code).

## Set up Windows (WSL2 with Ubuntu)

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
   sudo apt install -y git redis-server gh build-essential curl
   ```

3. **Install Node.js 22** with nvm:

   ```sh
   curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
   ```

   Close and reopen Ubuntu, then:

   ```sh
   nvm install 22
   nvm alias default 22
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

6. Optional, for [running as close to Databricks as a laptop allows](#optional-run-as-close-to-databricks-as-a-laptop-allows):
   install [Docker Desktop](https://www.docker.com/products/docker-desktop/) on
   Windows and turn on Settings → Resources → WSL integration for Ubuntu; and
   install the Databricks CLI inside Ubuntu:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/databricks/setup-cli/main/install.sh | sudo sh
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

1. **Clone the repo**, with its `vendor/ux-builder` submodule:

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
   sudo npx playwright install-deps chromium
   ```

3. **Your settings file.** Copy the example; you can leave it as it is:

   ```sh
   cp apps/studio/.env.example apps/studio/.env
   ```

   Never commit `apps/studio/.env`; git already ignores it.

4. **Start the studio:**

   ```sh
   npm run dev
   ```

   When it prints `UX Builder Studio: http://localhost:5173`, open that address
   in your browser (on Windows, your normal Windows browser works).

5. **Sign in.** The studio runs with a made-up law firm, Harbor & Vale LLP, so
   sign-in, groups and the data catalog behave as they do in an organisation.
   Click **Sign in** and pick a person:

   | Person | Can build apps | Sees in the data catalog |
   | --- | --- | --- |
   | Alex Morgan | Yes | Everything; may change matters |
   | Priya Shah | Yes | Litigation only, budgets masked |
   | Sam Okafor | Yes | Everything; may change invoices and clients |
   | Jordan Lee | Yes | Employees, with pay |
   | Casey Brooks | No | Uses apps shared with them |

   Or skip sign-in entirely: `STUDIO_AUTH=none npm run dev` gives you one local
   owner, with no organisation and no catalog.

6. **Try it.** Ask the App Expert "Build a time tracker", or start an app with
   **New app**. Stop the studio with `Ctrl+C` in the terminal.

Your apps, versions and data live in `apps/studio/.data` on your machine.
Delete that folder to start from an empty studio.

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
beside your `npm run dev`. It signs in, builds an app with the scripted
assistant, uses it as each person, publishes it and more, and writes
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

4. **After review and merge,** a maintainer deploys `main` to the studio on
   Databricks. Automatic deploys on merge are planned.

## Optional: run as close to Databricks as a laptop allows

This runs a real PostgreSQL 18 (as Lakebase is) and the App Expert on the
Databricks workspace's own model, the same one the deployed studio uses. You
need Databricks workspace access, Docker Desktop and the Databricks CLI (the
optional steps in the setup sections).

```sh
databricks auth login --profile dbw-dev-eus2 --host https://adb-7405619521761591.11.azuredatabricks.net
cp apps/studio/.env.databricks-like.example apps/studio/.env.databricks-like
npm run dev:databricks-like --workspace @ux-builder/studio
```

It starts Docker and PostgreSQL if they aren't running, calls the model as you
(each App Expert turn is billed to the workspace), and keeps your Databricks
sign-in fresh while it runs. Sign-in, groups and the data catalog are still the
local sample organisation.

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
| `docs` | How the studio works, and how it fits with Batten |

## Troubleshooting

| You see | Do this |
| --- | --- |
| `UMF ... has no SDK build for win32` | You are running on Windows directly. Run everything inside Ubuntu (WSL2), with the code in your Linux home folder |
| `Redis did not start` | Install Redis (Mac: `brew install redis`; Ubuntu: `sudo apt install redis-server`), or set `REDIS_PORT` in `apps/studio/.env` to a Redis that is already running. Never use port 6399 |
| `Port ... is in use` | Another copy of the studio is running. Stop it with `Ctrl+C`, or change `STUDIO_WEB_PORT` and `STUDIO_API_PORT` in `apps/studio/.env` |
| `vendor/ux-builder` is empty, or setup fails on a patch | Run `git submodule update --init --recursive`, then `npm run setup` again |
| `node: command not found`, or Node older than 22 | Open a new terminal, then `nvm use 22` |
| The end-to-end walkthrough fails to start a browser (Ubuntu) | Run `sudo npx playwright install-deps chromium` |
| The App Expert says it is a scripted builder | No AI model is set up. That's fine for most work; for a real assistant, use the Databricks option above, or add an `ANTHROPIC_API_KEY` to `apps/studio/.env` if you have one |
| A page is blank after pulling new changes | Stop the studio, run `npm ci && npm run setup`, start it again, and reload the page |
| `databricks auth token` errors with "refresh token is invalid" | Sign in again: `databricks auth login --profile dbw-dev-eus2` |
