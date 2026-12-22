#!/usr/bin/env bash
# イメージの動作確認（CI から呼ぶ）。dry-run だけで動かし、秘密は使わない。
# usage: docker/smoke.sh <image>
set -euo pipefail

image=$1
name=bsky-bots-smoke

cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

fail() {
  echo "NG: $1" >&2
  docker logs "$name" >&2 || true
  exit 1
}

# 途中で閉じるパイプ（grep -q）は pipefail で誤って失敗しうるので、読み切ってから調べる。
has_log() { grep -q -- "$1" <<<"$(docker logs "$name" 2>&1)"; }

# 外（ホスト）から /healthz が 200 を返すまで待つ。$1 = ホスト側のポート
wait_healthy() {
  for _ in $(seq 30); do
    curl -fsS "http://127.0.0.1:$1/healthz" 2>/dev/null && return 0
    sleep 1
  done
  fail "/healthz が 200 にならない"
}

stop_cleanly() {
  docker stop -t 30 "$name" >/dev/null
  local code
  code=$(docker inspect -f '{{.State.ExitCode}}' "$name")
  [ "$code" = 0 ] || fail "SIGTERM の後の終了コードが $code"
  has_log '\[scheduler\] stopped' || fail "stopped の行が無い"
}

echo "== root 所有・0755 の /data（Proxmox の新しい mount point と同じ）で、uid 1000 で動く。ポートも変える"
cleanup
docker run -d --name "$name" --tmpfs /data:rw,uid=0,gid=0,mode=0755 \
  -e PORT=9090 -p 127.0.0.1:19090:9090 \
  -e BOT_JOBS=jiho -e JOB_CRON_JIHO='*/5 * * * * *' -e JOB_JITTER_JIHO=0 "$image" >/dev/null
wait_healthy 19090
owner=$(docker exec "$name" stat -c '%u:%g' /data/scheduler-state.json)
[ "$owner" = 1000:1000 ] || fail "状態ファイルの所有者が $owner"
docker exec "$name" node dist/scheduler/healthcheck.js || fail "healthcheck.js が失敗"
for _ in $(seq 30); do
  has_log 'done job=jiho .*exit=0' && break
  sleep 1
done
has_log 'done job=jiho .*exit=0' || fail "dry-run の jiho が exit=0 で終わらない"
stop_cleanly

echo "== root 以外の任意の uid でも動く"
cleanup
docker run -d --name "$name" --user 12345:12345 -p 127.0.0.1:18080:8080 "$image" >/dev/null
wait_healthy 18080
stop_cleanly

echo "OK"
