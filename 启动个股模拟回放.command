#!/bin/zsh
set -eu
cd -- "${0:A:h}"
if [[ ! -x .runtime/venv/bin/python3 ]]; then
  echo '请先按 docs/rolling-chart.md 的说明安装本地测试环境。'
  exit 1
fi
export PYTHONPATH="$PWD"
exec .runtime/venv/bin/python3 -B tests/rolling_preview.py --open
