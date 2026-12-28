#!/bin/sh
# Launchd entry of the progress watcher: sh progress-publisher-main.sh <checkout> <node>.
# Updating the checkout is best effort and never stops the watcher: launchd sends stderr to
# /dev/null, so the reason of a failed update is recorded by progress.mjs (checkout-status.json).
checkout=$1
node=$2
git=/usr/bin/git
if "$git" -C "$checkout" fetch --quiet origin main 2>/dev/null; then
  target=$("$git" -C "$checkout" rev-parse refs/remotes/origin/main 2>/dev/null)
  if [ -n "$target" ] && [ "$("$git" -C "$checkout" rev-parse HEAD)" != "$target" ] \
    && [ "$("$git" -C "$checkout" branch --show-current)" = main ] \
    && [ -z "$("$git" -C "$checkout" status --porcelain)" ]; then
    "$git" -C "$checkout" merge --quiet --ff-only "$target" 2>/dev/null || true
  fi
fi
NEXELOQ_TASKS_REF=$("$git" -C "$checkout" rev-parse HEAD 2>/dev/null)
export NEXELOQ_TASKS_REF
exec "$node" "$checkout/tools/agents/progress.mjs" watch --once
