#!/bin/sh
set -eu

mkdir -p \
  "$CODEHIVE_ROOT" \
  "$WORKSPACES_DIR" \
  "$LOGS_DIR" \
  "$HOME/.config/opencode" \
  "$HOME/.local/share/opencode"

if [ "$(id -u)" = "0" ]; then
  chown codehive:codehive "$HOME" "$CODEHIVE_ROOT" "$HOME/.config" "$HOME/.config/opencode" "$HOME/.local" "$HOME/.local/share" "$HOME/.local/share/opencode" 2>/dev/null || true

  if [ "${CHOWN_BIND_MOUNTS:-1}" = "1" ]; then
    chown -R codehive:codehive "$CODEHIVE_ROOT" "$HOME/.config/opencode" "$HOME/.local/share/opencode"
  fi

  exec gosu codehive "$@"
fi

exec "$@"
