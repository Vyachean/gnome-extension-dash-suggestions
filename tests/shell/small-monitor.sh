#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Vyachean. Original author attribution: see NOTICE (GPLv3 section 7(b)).
set -euo pipefail
# GNOME's test tool has a fixed 1280x720 virtual monitor. Its --wrap
# interface is intended for command wrappers. Substitute only that explicit
# argument, refusing to run if upstream changes its invocation.
args=("$@")
matched=0
for ((i=1; i<${#args[@]}; i++)); do
  if [[ "${args[i-1]}" == --virtual-monitor && "${args[i]}" == 1280x720 ]]; then
    args[i]=800x600
    matched=$((matched+1))
  fi
done
[[ "$matched" == 1 ]]
exec "${args[@]}"
