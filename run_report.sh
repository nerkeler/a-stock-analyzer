#!/bin/bash
# /etc/environment 使用 KEY=value 格式（无 export），需要 eval 才能在 bash 中生效
if [ -f /etc/environment ]; then
    eval "$(sed 's/^/export /' /etc/environment)"
fi
cd /path/to/a-stock-analyzer-public

TYPE="$1"
MODE="$2"
shift 2>/dev/null || true

case "$TYPE" in
    --type)
        python scripts/stock_daily_report.py "$TYPE" "$MODE"
        ;;
    --score)
        python scripts/daily_score.py "$@"
        ;;
    *)
        echo "Usage: run_report.sh --type noon|close [args...]"
        echo "       run_report.sh --score [--date YYYY-MM-DD]"
        exit 1
        ;;
esac
