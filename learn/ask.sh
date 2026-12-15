#!/bin/sh
# 给 agent 用的最快入口：curl 直连常驻服务，不启 Python。
#
#   learn/ask.sh GET '/profile?lite=1'
#   learn/ask.sh POST /next '{"advance":false}'
#   learn/ask.sh POST /answer '{"qid":"I.9.mix-2","choice":4}'
#   learn/ask.sh status            # 服务没起时打印 ok:false，不静默失败
#
# token 在 $SOKO_LEARN_HOME/token（默认 ~/.soko-learn/token）。

BASE="${SOKO_LEARN_SERVER:-http://127.0.0.1:8791}"
HOME_DIR="${SOKO_LEARN_HOME:-$HOME/.soko-learn}"
TOKEN="$(cat "$HOME_DIR/token" 2>/dev/null)"

METHOD="$1"
if [ -z "$METHOD" ]; then
  echo '{"ok":false,"error":"用法：learn/ask.sh GET|POST /path [json]"}'
  exit 2
fi
if [ "$METHOD" = "status" ]; then
  curl -s --max-time 3 "$BASE/status" -H "Authorization: Bearer $TOKEN" || \
    echo '{"ok":false,"error":"服务没起：python3 learn/server.py start"}'
  exit 0
fi

PATH_="$2"
BODY="$3"
if [ -z "$PATH_" ]; then
  echo '{"ok":false,"error":"缺路径，例如 /next"}'
  exit 2
fi

if [ -n "$BODY" ]; then
  curl -s --max-time 20 -X "$METHOD" "$BASE$PATH_" \
    -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' \
    -d "$BODY" || echo '{"ok":false,"error":"连不上服务"}'
else
  curl -s --max-time 20 -X "$METHOD" "$BASE$PATH_" \
    -H "Authorization: Bearer $TOKEN" || echo '{"ok":false,"error":"连不上服务"}'
fi
