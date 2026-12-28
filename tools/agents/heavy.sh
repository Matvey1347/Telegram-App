#!/bin/zsh
# Runs a heavy check in one of two machine-wide lanes: heavy.sh <command...>
# Installed to ~/.config/nexeloq-agents/heavy.sh by `node tools/agents/load-guard.mjs install`.
# Before taking a lane it waits while load-guard reports the Mac as busy (at most
# 20 minutes, then it runs anyway), and the check runs at utility priority so the
# interface stays responsive. A missing or stale level file means "ok".
d=${NEXELOQ_HEAVY_DIR:-$HOME/.config/nexeloq-agents}
level=$d/load-level.json
busy() {
  [[ -f $level ]] || return 1
  (( $(date +%s) - $(stat -f %m $level) < 60 )) || return 1
  ! grep -q '"level":"ok"' $level
}
waited=0
m=$(mktemp -u)
while true; do
  for lane in heavy-2 heavy; do
    while busy && (( waited < 1200 )); do sleep 5; waited=$(( waited + 5 )); done
    # exit code 75 from lockf means "lane busy"
    /usr/bin/lockf -s -t 0 -k $d/$lane.lock /bin/zsh -c 'touch "$1"; shift; exec taskpolicy -c utility nice "$@"' lane $m "$@"
    code=$?
    if [[ -e $m ]]; then rm -f $m; exit $code; fi
  done
  sleep 2
done
