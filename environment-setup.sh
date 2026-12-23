#!/usr/bin/env bash
# UX Builder Studio: set up this machine, get the repo, then set it up.
#
# From nothing (copy and paste into Terminal, or the Ubuntu window on Windows):
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/DocumentDrivenDX/ux-builder-studio/main/environment-setup.sh)"
# From inside the repo:
#   ./environment-setup.sh            check, install or update what's missing, then set up the repo
#   ./environment-setup.sh --check    only report what is installed and what is missing
#   ./environment-setup.sh --yes      don't ask before installing or updating
#   ./environment-setup.sh --dir PATH where to clone the repo when run from outside it (default ~/Dev/ux-builder-studio)
#   ./environment-setup.sh --help
#
# Works on macOS (Homebrew) and on Ubuntu or Debian, including Ubuntu in WSL2
# on Windows. It never stops at the first problem: each step reports what it
# found and what it did, and the summary at the end lists anything left to do.
# Safe to run again at any time. docs/getting-started.md lists the same steps
# for doing them by hand.

set -u

# ---------- settings ----------
NODE_MAJOR=22
NPM_VERSION=11.17.0
NVM_VERSION="v0.40.3"
# The Databricks workspace is yours to name (DATABRICKS_CONFIG_PROFILE and DATABRICKS_HOST): in the environment,
# or in apps/studio/.env.databricks-like, which git ignores. Step 6 reads them.

REPO_URL="https://github.com/DocumentDrivenDX/ux-builder-studio.git"
CHECK_ONLY=0
ASSUME_YES=0
SKIP_REPO=0
CLONE_DIR="${UXBS_DIR:-}"
ARGS=("$@")
while [ $# -gt 0 ]; do
  case "$1" in
    --check) CHECK_ONLY=1 ;;
    --yes|-y) ASSUME_YES=1 ;;
    --skip-repo) SKIP_REPO=1 ;;
    --dir) shift; CLONE_DIR="${1:-}" ;;
    --dir=*) CLONE_DIR="${1#--dir=}" ;;
    --help|-h) echo "UX Builder Studio environment setup. Options: --check, --yes, --skip-repo, --dir PATH. See docs/getting-started.md."; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)"; exit 2 ;;
  esac
  shift
done

# Where this script is: the repo, when run from it; anything else (piped from curl) means the repo must be fetched.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" 2>/dev/null && pwd)"
if [ -f "$SCRIPT_DIR/apps/studio/package.json" ]; then REPO_DIR="$SCRIPT_DIR"; IN_REPO=1; else REPO_DIR=""; IN_REPO=0; fi

# ---------- output ----------
if [ -t 1 ]; then B=$'\033[1m'; G=$'\033[32m'; Y=$'\033[33m'; R=$'\033[31m'; D=$'\033[2m'; N=$'\033[0m'; else B=""; G=""; Y=""; R=""; D=""; N=""; fi
SUMMARY=()
TODO=()
section() { printf '\n%s== %s ==%s\n' "$B" "$1" "$N"; }
ok()   { printf '  %s✓%s %s\n' "$G" "$N" "$1"; SUMMARY+=("ok|$1"); }
warn() { printf '  %s!%s %s\n' "$Y" "$N" "$1"; SUMMARY+=("warn|$1"); }
fail() { printf '  %s✗%s %s\n' "$R" "$N" "$1"; SUMMARY+=("fail|$1"); }
note() { printf '  %s%s%s\n' "$D" "$1" "$N"; }
todo() { TODO+=("$1"); }
have() { command -v "$1" >/dev/null 2>&1; }
# Run a command, showing it; never stops the script.
run() { printf '  %s$ %s%s\n' "$D" "$*" "$N"; "$@"; local s=$?; [ $s -ne 0 ] && printf '  %s(exited %s)%s\n' "$R" "$s" "$N"; return $s; }
# Is there a person at the keyboard? (also when this script is piped from curl)
interactive() { [ -t 0 ] || { [ -r /dev/tty ] && [ -w /dev/tty ] && : 2>/dev/null </dev/tty; }; }
prompt() { local reply; if [ -t 0 ]; then read -r -p "$1" reply; else read -r -p "$1" reply </dev/tty; fi; printf '%s' "$reply"; }
ask() {
  [ "$CHECK_ONLY" = 1 ] && return 1
  [ "$ASSUME_YES" = 1 ] && return 0
  interactive || return 0
  local reply; reply="$(prompt "  $1 [Y/n] ")"; [[ -z "$reply" || "$reply" =~ ^[Yy] ]]
}
# Is version $1 at least $2? (dotted numbers)
at_least() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" = "$2" ]; }
vnum() { grep -Eo '[0-9]+(\.[0-9]+)+' | head -n1; }

# ---------- 1. this machine ----------
section "This machine"
OS="unknown"; IS_WSL=0
case "$(uname -s)" in
  Darwin) OS="mac" ;;
  Linux)
    if grep -qi microsoft /proc/version 2>/dev/null; then IS_WSL=1; fi
    if [ -r /etc/os-release ]; then . /etc/os-release; case "${ID:-} ${ID_LIKE:-}" in *ubuntu*|*debian*) OS="debian" ;; esac; fi ;;
  MINGW*|MSYS*|CYGWIN*) OS="windows" ;;
esac
ARCH="$(uname -m)"
case "$OS" in
  mac) ok "macOS $(sw_vers -productVersion 2>/dev/null) on $ARCH" ;;
  debian) ok "${PRETTY_NAME:-Linux} on $ARCH$([ $IS_WSL = 1 ] && echo ' (WSL2 on Windows)')" ;;
  windows)
    fail "This is Windows itself (Git Bash or similar). The studio runs inside WSL2 with Ubuntu."
    echo "  Open PowerShell as Administrator, run: wsl --install   then restart, open Ubuntu, clone the repo there, and run this script again."
    echo "  See docs/getting-started.md, section 'Set up Windows (WSL2 with Ubuntu)'."
    exit 1 ;;
  *) fail "Unsupported system ($(uname -s)). Use macOS, or Ubuntu or Debian (WSL2 on Windows)."; exit 1 ;;
esac
# UMF's SDK, which validates every app, is built for Apple silicon Macs and 64-bit Intel or AMD Linux only.
case "$OS/$ARCH" in
  mac/arm64|debian/x86_64) ;;
  *) fail "UMF's SDK, which the studio needs, has no build for $([ "$OS" = mac ] && echo "an Intel Mac" || echo "Linux on $ARCH"). It needs an Apple silicon Mac, or 64-bit Intel or AMD Linux (WSL2 on a typical Windows PC is fine)."
     [ "$CHECK_ONLY" = 1 ] || exit 1 ;;
esac
if [ $IS_WSL = 1 ] && [ -n "$REPO_DIR" ] && [[ "$REPO_DIR" == /mnt/* ]]; then
  warn "The repo is under $REPO_DIR (the Windows drive). It works, but is much slower: clone it into your Linux home folder (~) instead."
fi
[ "$CHECK_ONLY" = 1 ] && note "Check only: nothing will be installed or changed."

# ---------- 2. package manager ----------
section "Package manager"
if [ "$OS" = mac ]; then
  if ! have brew; then
    for p in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$p" ] && eval "$("$p" shellenv)"; done
  fi
  if have brew; then
    ok "Homebrew $(brew --version | vnum)"
  elif ask "Homebrew is not installed. Install it?"; then
    run /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    for p in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$p" ] && eval "$("$p" shellenv)"; done
    if have brew; then
      ok "Homebrew installed"
      todo "Add Homebrew to your shell for new terminals: run the 'Next steps' commands Homebrew printed (usually: echo 'eval \"\$($(command -v brew) shellenv)\"' >> ~/.zprofile)"
    else fail "Homebrew did not install"; fi
  else
    fail "Homebrew is missing"; todo "Install Homebrew: https://brew.sh"
  fi
else
  if have apt-get; then ok "apt"; else fail "apt-get not found"; fi
  APT_UPDATED=0
fi

# Install or update one package. $1 = what to call it, $2 = brew formula (or "cask:<name>"), $3 = apt package,
# $4 = a command that, when found, means it is already there (from any source; then nothing is reinstalled).
pkg() {
  local label="$1" brewname="$2" aptname="$3" cmd="${4:-}"
  if [ -n "$cmd" ] && have "$cmd" && ! { [ "$OS" = mac ] && brew list --formula "$brewname" >/dev/null 2>&1; }; then
    ok "$label ($(command -v "$cmd"))"; return 0
  fi
  if [ "$OS" = mac ]; then
    have brew || { fail "$label: needs Homebrew"; return 1; }
    if [[ "$brewname" == cask:* ]]; then
      local cask="${brewname#cask:}"
      if brew list --cask "$cask" >/dev/null 2>&1; then ok "$label (installed)"; return 0; fi
      ask "Install $label?" && run brew install --cask "$cask" && ok "$label installed" && return 0
      fail "$label is missing"; todo "brew install --cask $cask"; return 1
    fi
    if brew list --formula "$brewname" >/dev/null 2>&1; then
      if [ -n "$(brew outdated --quiet "$brewname" 2>/dev/null)" ]; then
        if ask "$label has an update. Upgrade it?"; then run brew upgrade "$brewname" && ok "$label upgraded" && return 0; fi
        warn "$label is installed, with an update available (brew upgrade $brewname)"; return 0
      fi
      ok "$label (up to date)"; return 0
    fi
    ask "Install $label?" && run brew install "$brewname" && ok "$label installed" && return 0
    fail "$label is missing"; todo "brew install $brewname"; return 1
  else
    if dpkg -s "$aptname" >/dev/null 2>&1; then ok "$label (installed)"; return 0; fi
    if ask "Install $label (sudo apt-get install $aptname)?"; then
      [ "$APT_UPDATED" = 1 ] || { run sudo apt-get update && APT_UPDATED=1; }
      run sudo apt-get install -y "$aptname" && ok "$label installed" && return 0
    fi
    fail "$label is missing"; todo "sudo apt-get install -y $aptname"; return 1
  fi
}

# ---------- 3. the repo, when run from outside it ----------
if [ "$IN_REPO" = 0 ]; then
  section "Get the repo"
  if [ "$OS" = debian ]; then pkg "curl" "" curl; pkg "certificates" "" ca-certificates; fi
  pkg "git" git git git || { fail "git is needed to get the repo"; exit 1; }
  default_dir="$HOME/Dev/ux-builder-studio"
  dir="$CLONE_DIR"
  if [ -z "$dir" ]; then
    dir="$default_dir"
    if interactive && [ "$ASSUME_YES" = 0 ] && [ "$CHECK_ONLY" = 0 ]; then
      answer="$(prompt "  Where should the repo go? [$default_dir] ")"
      [ -n "$answer" ] && dir="$answer"
    fi
  fi
  dir="${dir/#\~/$HOME}"
  case "$dir" in /*) ;; *) dir="$PWD/$dir" ;; esac
  if [ -f "$dir/apps/studio/package.json" ]; then
    ok "The repo is already at $dir"
    if [ "$CHECK_ONLY" = 0 ] && ask "Update it to the latest main (git pull)?"; then run git -C "$dir" pull --ff-only && run git -C "$dir" submodule update --init --recursive; fi
  elif [ -e "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ]; then
    fail "$dir already exists and is not the repo. Run again with --dir PATH (or answer with another folder)."; exit 1
  elif [ "$CHECK_ONLY" = 1 ]; then
    warn "The repo is not cloned yet (it would go to $dir)"; exit 0
  else
    run mkdir -p "$(dirname "$dir")" || { fail "Could not create $(dirname "$dir")"; exit 1; }
    run git clone --recurse-submodules "$REPO_URL" "$dir" || { fail "Could not clone $REPO_URL"; exit 1; }
    ok "Cloned to $dir"
  fi
  printf '\n  %sContinuing with the setup script in the repo…%s\n' "$B" "$N"
  exec bash "$dir/environment-setup.sh" "${ARGS[@]}"
fi

# ---------- 4. tools ----------
section "Tools"
if [ "$OS" = debian ]; then
  pkg "curl" "" curl
  pkg "certificates" "" ca-certificates
  pkg "build tools" "" build-essential
  pkg "unzip (the Databricks CLI installer needs it)" "" unzip
fi
pkg "git" git git git && note "$(git --version 2>/dev/null)"
pkg "Redis (the studio starts it)" redis redis-server redis-server
if have redis-server; then
  v="$(redis-server --version | vnum)"; at_least "$v" "6.0" && note "redis-server $v" || warn "redis-server $v is older than 6.0; update it"
fi
pkg "GitHub CLI" gh gh gh
# Batten's local runtime is built and run with uv and Bun.
export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"
if ! have uv; then
  if [ "$OS" = mac ]; then
    pkg "uv (Batten runtime)" uv uv uv
  elif ask "Install uv (Batten runtime) with Astral's installer?"; then
    run bash -c "curl -LsSf https://astral.sh/uv/install.sh | sh"
    export PATH="$HOME/.local/bin:$PATH"
    have uv && ok "uv installed" || fail "uv did not install"
  else fail "uv is missing"; todo "curl -LsSf https://astral.sh/uv/install.sh | sh"; fi
else ok "uv ($(command -v uv))"; fi
if ! have bun; then
  if [ "$OS" = mac ]; then
    pkg "Bun (Batten runtime)" oven-sh/bun/bun bun bun
  elif ask "Install Bun (Batten runtime) with Bun's installer?"; then
    run bash -c "curl -fsSL https://bun.sh/install | bash"
    export PATH="$HOME/.bun/bin:$PATH"
    have bun && ok "Bun installed" || fail "Bun did not install"
  else fail "Bun is missing"; todo "curl -fsSL https://bun.sh/install | bash"; fi
else ok "Bun ($(command -v bun))"; fi

# Databricks CLI: Homebrew tap on macOS, the official installer on Linux.
if have databricks; then
  v="$(databricks --version 2>/dev/null | vnum)"
  if [ "$OS" = mac ] && [ -n "$(brew outdated --quiet databricks 2>/dev/null)" ]; then
    if ask "The Databricks CLI ($v) has an update. Upgrade it?"; then run brew upgrade databricks && ok "Databricks CLI upgraded"; else warn "Databricks CLI $v (update available: brew upgrade databricks)"; fi
  else ok "Databricks CLI $v"; fi
elif ask "Install the Databricks CLI?"; then
  if [ "$OS" = mac ]; then run brew tap databricks/tap && run brew install databricks
  else run bash -c "curl -fsSL https://raw.githubusercontent.com/databricks/setup-cli/main/install.sh | sudo sh"; fi
  have databricks && ok "Databricks CLI installed" || fail "The Databricks CLI did not install"
else
  fail "The Databricks CLI is missing"; todo "Install the Databricks CLI (see docs/getting-started.md)"
fi

# VS Code: on macOS a cask; in WSL it lives on Windows.
if [ "$OS" = mac ]; then
  if have code || [ -d "/Applications/Visual Studio Code.app" ]; then ok "VS Code"; else pkg "VS Code" cask:visual-studio-code ""; fi
elif [ $IS_WSL = 1 ]; then
  if have code; then ok "VS Code (Windows), reachable from Ubuntu"; else warn "VS Code not found: install it on Windows, with the WSL extension"; todo "Install VS Code on Windows (code.visualstudio.com) and its WSL extension"; fi
else
  have code && ok "VS Code" || warn "VS Code not found (optional): code.visualstudio.com"
fi
have docker && note "Docker found (optional: only for a local PostgreSQL 18)" || note "Docker not found (optional: only for a local PostgreSQL 18)"

# ---------- 5. Node.js ----------
section "Node.js $NODE_MAJOR"
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
if ! type nvm >/dev/null 2>&1; then
  if ask "Install nvm (the Node.js version manager)?"; then
    run bash -c "curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/$NVM_VERSION/install.sh | bash"
    [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
  fi
fi
if type nvm >/dev/null 2>&1; then
  ok "nvm $(nvm --version)"
  # The repo's .nvmrc names Node 22; another project's default is left alone.
  current="$(node --version 2>/dev/null | vnum)"
  if [ -n "$current" ] && [ "${current%%.*}" -ge "$NODE_MAJOR" ] 2>/dev/null; then
    if [ "${current%%.*}" = "$NODE_MAJOR" ]; then ok "Node $current"; else ok "Node $current (the studio is tested on $NODE_MAJOR; 'nvm use' in the repo switches to it)"; fi
  elif nvm ls "$NODE_MAJOR" >/dev/null 2>&1 && nvm use "$NODE_MAJOR" >/dev/null 2>&1; then
    ok "Node $(node --version) (switched for this run; 'nvm use' in the repo does the same)"
  elif ask "Node $NODE_MAJOR is not installed${current:+ (active: $current)}. Install it?"; then
    run nvm install "$NODE_MAJOR" && nvm use "$NODE_MAJOR" >/dev/null
    [ -z "$current" ] && nvm alias default "$NODE_MAJOR" >/dev/null
    [ "$(node --version 2>/dev/null | vnum | cut -d. -f1)" = "$NODE_MAJOR" ] && ok "Node $(node --version)" || fail "Node $NODE_MAJOR did not install"
  else
    fail "Node $NODE_MAJOR or newer is not available${current:+ (active: $current)}"; todo "nvm install $NODE_MAJOR"
  fi
else
  v="$(node --version 2>/dev/null | vnum)"
  if [ -n "$v" ] && [ "${v%%.*}" -ge "$NODE_MAJOR" ] 2>/dev/null; then warn "Node $v without nvm (fine, but nvm makes updates easier)"
  else fail "Node $NODE_MAJOR is missing"; todo "Install nvm, then: nvm install $NODE_MAJOR"; fi
fi
# The lock file is npm 11's; Node 22 comes with npm 10, which refuses it.
if command -v npm >/dev/null 2>&1; then
  npm_v="$(npm --version 2>/dev/null)"
  if [ "${npm_v%%.*}" -ge 11 ] 2>/dev/null; then ok "npm $npm_v"
  elif ask "npm $npm_v is too old for the repo's lock file. Install npm $NPM_VERSION?"; then
    run npm install -g "npm@$NPM_VERSION" && ok "npm $(npm --version)" || fail "npm $NPM_VERSION did not install"
  else fail "npm 11 or newer is needed (active: $npm_v)"; todo "npm install -g npm@$NPM_VERSION"; fi
fi

# ---------- 6. sign-ins ----------
section "Sign-ins"
if [ -z "$(git config --global user.name 2>/dev/null)" ] || [ -z "$(git config --global user.email 2>/dev/null)" ]; then
  warn "git doesn't know who you are yet"; todo "git config --global user.name \"Your Name\" && git config --global user.email \"you@example.com\""
else ok "git: $(git config --global user.name) <$(git config --global user.email)>"; fi
if have gh; then
  if gh auth status >/dev/null 2>&1; then ok "GitHub: signed in"
  elif interactive && ask "Sign in to GitHub now (opens a browser)?"; then run gh auth login --hostname github.com --git-protocol https --web
  else warn "GitHub: not signed in"; todo "gh auth login"; fi
fi
# A setting from the environment, or from the studio's settings file (<...> is a placeholder of its example).
setting() {
  local v="${!1:-}" f="$REPO_DIR/apps/studio/.env.databricks-like"
  [ -z "$v" ] && [ -f "$f" ] && v="$(sed -n "s/^$1=//p" "$f" | tail -n1 | tr -d "\"'")"
  case "$v" in "<"*">") v="" ;; esac
  printf '%s' "$v"
}
if have databricks; then
  DATABRICKS_PROFILE="$(setting DATABRICKS_CONFIG_PROFILE)"; DATABRICKS_WORKSPACE="$(setting DATABRICKS_HOST)"
  if [ -z "$DATABRICKS_PROFILE" ] || [ -z "$DATABRICKS_WORKSPACE" ]; then
    warn "Databricks: no workspace named yet"
    todo "Set DATABRICKS_CONFIG_PROFILE, DATABRICKS_HOST and DATABRICKS_WAREHOUSE_ID in apps/studio/.env.databricks-like (your team knows the values), then run this again to sign in"
  elif databricks auth token --profile "$DATABRICKS_PROFILE" >/dev/null 2>&1; then
    ok "Databricks: signed in as $(databricks auth describe --profile "$DATABRICKS_PROFILE" -o json 2>/dev/null | grep -Eo '"username" *: *"[^"]+"' | head -n1 | sed 's/.*: *"//; s/"$//') (profile $DATABRICKS_PROFILE)"
  elif interactive && ask "Sign in to Databricks now (opens a browser)?"; then
    run databricks auth login --profile "$DATABRICKS_PROFILE" --host "$DATABRICKS_WORKSPACE"
  else
    warn "Databricks: not signed in (profile $DATABRICKS_PROFILE)"; todo "databricks auth login --profile $DATABRICKS_PROFILE --host $DATABRICKS_WORKSPACE"
  fi
fi

# ---------- 7. the repo ----------
if [ "$SKIP_REPO" = 0 ]; then
  section "The repo"
  cd "$REPO_DIR" || exit 1
  if [ "$CHECK_ONLY" = 1 ]; then
    [ -f vendor/ux-builder/package.json ] && ok "ux-builder submodule present" || warn "ux-builder submodule not fetched"
    [ -f vendor/batten/docs/services.json ] && ok "Batten submodule present" || warn "Batten submodule not fetched (git submodule update --init)"
    [ -d node_modules ] && ok "Packages installed" || warn "Packages not installed (npm ci)"
    [ -f apps/studio/.umf/installed.json ] && ok "UMF SDK installed" || warn "UMF SDK not installed (npm run setup)"
    [ -f apps/studio/.env.databricks-like ] && ok "Settings file present" || warn "No apps/studio/.env.databricks-like yet"
  elif have node && have npm; then
    run git submodule update --init --recursive && ok "Submodules (ux-builder, Batten)" || fail "Could not fetch the submodules (ux-builder, Batten)"
    if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
      run npm ci && ok "Packages installed" || fail "npm ci failed"
    else ok "Packages up to date"; fi
    run npm run setup && ok "Studio set up (ux-builder built, UMF SDK, test browser)" || fail "npm run setup failed (see above)"
    if [ "$OS" = debian ]; then
      # Playwright runs apt-get through sudo itself (sudo alone would lose nvm's Node from the PATH).
      if ask "Install the test browser's system libraries (asks for your password)?"; then
        run npx --yes playwright install-deps chromium && ok "Browser libraries" || warn "Browser libraries did not install"
      fi
    fi
    [ -f apps/studio/.env ] || { cp apps/studio/.env.example apps/studio/.env && ok "Created apps/studio/.env from its example"; }
    [ -f apps/studio/.env.databricks-like ] || { cp apps/studio/.env.databricks-like.example apps/studio/.env.databricks-like && ok "Created apps/studio/.env.databricks-like from its example"; }
  else
    fail "Skipped the repo: Node.js is not available"
  fi
fi

# ---------- summary ----------
section "Summary"
n_ok=0; n_warn=0; n_fail=0
for s in "${SUMMARY[@]}"; do case "${s%%|*}" in ok) n_ok=$((n_ok+1)) ;; warn) n_warn=$((n_warn+1)) ;; fail) n_fail=$((n_fail+1)) ;; esac; done
printf '  %s%d ready%s, %s%d to look at%s, %s%d missing%s\n' "$G" "$n_ok" "$N" "$Y" "$n_warn" "$N" "$R" "$n_fail" "$N"
if [ ${#TODO[@]} -gt 0 ]; then
  echo "  Left to do:"
  for t in "${TODO[@]}"; do echo "    - $t"; done
fi
if [ "$n_fail" = 0 ] && [ "$CHECK_ONLY" = 0 ]; then
  printf '\n  %sReady.%s Open a new terminal (so nvm and Homebrew are on your PATH), then:\n' "$B" "$N"
  echo "    cd \"$REPO_DIR\""
  echo "    npm run dev:databricks --workspace @ux-builder/studio     # then open http://localhost:5173"
fi
[ "$n_fail" = 0 ]
