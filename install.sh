#!/bin/sh
# Superficial: connect your coding agents to Chrome. Paste this into Terminal:
#
#   curl -fsSL https://raw.githubusercontent.com/hourafter4/superficialcontrol/main/install.sh | sh
#
# It needs nothing installed first. It uses Node.js 22 or newer (with its npx) if this computer has it; if not, it downloads the official
# Node.js from nodejs.org into ~/.superficialcontrol/node (checked against nodejs.org's published checksums). No admin
# password, no Homebrew, nothing outside that folder. Then it runs `npx superficial-control@latest setup`, which registers
# the bridge with Chrome and adds the browser tools to every agent it finds. Options pass through:
#   curl -fsSL …/install.sh | sh -s -- --dry-run        (or --only claude,cursor, or --remove)
set -eu

DIR="${SC_HOME:-$HOME/.superficialcontrol}"
DIST="${SC_NODE_DIST:-https://nodejs.org/dist/latest-v24.x}"            # tests point this at a local folder
SEARCH="${SC_NODE_SEARCH-/opt/homebrew/bin /usr/local/bin $HOME/.volta/bin}"   # where Node often is when PATH misses it

say() { printf '%s\n' "$*" >&2; }            # stderr: stdout carries the path of the Node.js found
fail() { say ""; say "Superficial could not be set up: $*"; exit 1; }

# New enough, and with npx beside it (some systems and apps bring node without npm).
ok_node() { [ -x "$1" ] && [ -x "$(dirname "$1")/npx" ] && "$1" -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' 2>/dev/null; }

find_node() {
  for n in "$(command -v node 2>/dev/null || true)" "$DIR/node/bin/node"; do
    [ -n "$n" ] && ok_node "$n" && { printf '%s' "$n"; return 0; }
  done
  for d in $SEARCH; do ok_node "$d/node" && { printf '%s' "$d/node"; return 0; }; done
  # nvm: its newest installed version
  for n in $(ls -d "$HOME"/.nvm/versions/node/v*/bin/node 2>/dev/null | sort -r); do
    ok_node "$n" && { printf '%s' "$n"; return 0; }
  done
  return 1
}

get_node() {
  case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) fail "this computer is not a Mac (or Linux)." ;; esac
  case "$(uname -m)" in arm64|aarch64) arch=arm64 ;; x86_64|amd64) arch=x64 ;; *) fail "unknown processor $(uname -m)." ;; esac
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  say "Node.js 22 or newer is not on this computer, so Superficial is downloading its own copy (about 50 MB, once)."
  curl -fsSL "$DIST/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt" || fail "could not reach $DIST. Check the internet connection and run the command again."
  line="$(grep " node-v[0-9.]*-$os-$arch.tar.gz\$" "$tmp/SHASUMS256.txt" | head -n 1)"
  [ -n "$line" ] || fail "nodejs.org has no Node.js for $os-$arch."
  sum="${line%% *}"; file="${line##* }"
  curl -fL --progress-bar "$DIST/$file" -o "$tmp/$file" || fail "the Node.js download failed. Run the command again."
  if command -v shasum >/dev/null 2>&1; then got="$(shasum -a 256 "$tmp/$file" | cut -d ' ' -f 1)"; else got="$(sha256sum "$tmp/$file" | cut -d ' ' -f 1)"; fi
  [ "$got" = "$sum" ] || fail "the Node.js download did not match nodejs.org's checksum, so it was not used. Run the command again."
  mkdir -p "$tmp/x"
  tar -xzf "$tmp/$file" -C "$tmp/x"
  rm -rf "$DIR/node"
  mkdir -p -m 700 "$DIR"                       # the bridge's log and sockets go here too: only the user's
  mv "$tmp/x/${file%.tar.gz}" "$DIR/node"
  ok_node "$DIR/node/bin/node" || fail "the downloaded Node.js does not run on this computer."
  printf '%s' "$DIR/node/bin/node"
}

main() {                                      # (all of it is read before any of it runs: a download that was cut off does nothing)
  say "Setting up Superficial…"
  NODE="$(find_node)" || NODE="$(get_node)"
  BIN="$(dirname "$NODE")"
  say "Using Node.js $("$NODE" -v) ($NODE)"
  say ""
  # npx and the setup it runs start `node` by name, so the Node.js found above goes first on PATH. The cache is our own: ~/.npm often has files
  # that belong to root (an old `sudo npm`), and npx stops at them. A request that hangs is tried again after 30 s (npm's own limit is 5 minutes).
  PATH="$BIN:$PATH" npm_config_cache="$DIR/npm-cache" npm_config_fetch_timeout=30000 npm_config_update_notifier=false npm_config_fund=false exec "$BIN/npx" -y superficial-control@latest setup "$@"
}
main "$@"
