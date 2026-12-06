#!/bin/sh
# Deploys the workbench from the machine the screenshots are on to the server it runs on.
#   workbench/deploy/push.sh <host> [branch]      for example: push.sh celestis
#
# 1. Checks that the pages are current and every place they name has its screenshot
#    (bun run workbench:pages -- --check). Anything missing stops here, before the server changes.
# 2. Copies the screenshots and their index to the server, so the pages there do not depend on
#    this machine being on. They are not in git (too large).
# 3. Runs deploy.sh on the server: pull, install, restart.
#
# The server's ~/.config/miami-wind-workbench.env must name the folder:
#   WORKBENCH_WHERE=/home/<user>/Work/miami-wind-workbench-where-miami-wind/1.2.2
# The earlier set (default Obsidian only) stays on the server as it is, for the few places the
# newer set could not show under both themes:
#   WORKBENCH_WHERE_BEFORE=/home/<user>/Work/miami-wind-workbench-where
set -eu
host=${1:?"Which server? For example: push.sh celestis"}
branch=${2:-}
cd "$(dirname "$0")/../.."
from=${WORKBENCH_WHERE:-$HOME/Work/miami-wind-obsidian-capture/where-miami-wind/1.2.2}
WORKBENCH_WHERE=$from bun run workbench:pages -- --check
rsync -a --delete "$from/" "$host:Work/miami-wind-workbench-where-miami-wind/1.2.2/"
# shellcheck disable=SC2029
ssh "$host" "cd ~/Work/miami-wind-workbench && sh workbench/deploy/deploy.sh $branch"
