# Sourced by the build / deploy / upstream scripts: the Unraid server's SSH host.
# $UNRAID_HOST, else the first line of .unraid-host at the repo root (git-ignored, so each
# clone keeps its own: `echo tower > .unraid-host`). Stops with a message when neither is set.
unraid_host() {
  local root h
  root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  h="${UNRAID_HOST:-}"
  [[ -n "$h" ]] || h="$(head -n1 "$root/.unraid-host" 2>/dev/null | tr -d '[:space:]')"
  if [[ -z "$h" ]]; then
    echo "error: no Unraid server: set UNRAID_HOST or put its SSH host in .unraid-host (repo root)" >&2
    return 1
  fi
  printf '%s' "$h"
}
