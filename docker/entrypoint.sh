#!/bin/sh
# コンテナの起動スクリプト。手順は DEPLOYMENT.md。
# - root で起動したとき: STATE_DIR の所有者を RUN_UID:RUN_GID に直し、その uid に落として実行する。
# - root 以外で起動したとき: 何も変えず、STATE_DIR に書けることだけ確かめて実行する。
set -eu

die() {
  printf 'bsky-bots-entrypoint: %s\n' "$1" >&2
  exit 1
}

: "${STATE_DIR:=/data}"
: "${RUN_UID:=1000}"
: "${RUN_GID:=1000}"
export STATE_DIR

if [ "$(id -u)" -ne 0 ]; then
  [ -d "$STATE_DIR" ] && [ -w "$STATE_DIR" ] ||
    die "$STATE_DIR に書けない（uid=$(id -u)）"
  exec "$@"
fi

for id in "$RUN_UID" "$RUN_GID"; do
  case "$id" in
    '' | 0* | *[!0-9]*) die "RUN_UID / RUN_GID は 1 以上の整数で指定する（$id）" ;;
  esac
done

# chown の対象になるので、システムやアプリの場所は受け付けない。
case "$(realpath -m -- "$STATE_DIR")" in
  / | /app | /app/* | /bin* | /boot* | /dev* | /etc* | /home | /lib* | /proc* | /root | /run | /sbin* | /sys* | /tmp | /usr* | /var)
    die "STATE_DIR に $STATE_DIR は指定できない（/data などの専用のディレクトリにする）" ;;
esac

as_user() {
  setpriv --reuid="$RUN_UID" --regid="$RUN_GID" --clear-groups --no-new-privs -- "$@"
}

mkdir -p "$STATE_DIR"
# ホストの bind mount など、chown できなくても書ければよいので、ここでは失敗にしない。
chown "$RUN_UID:$RUN_GID" "$STATE_DIR" 2>/dev/null || true
as_user test -w "$STATE_DIR" ||
  die "$STATE_DIR に uid $RUN_UID で書けない（ホスト側の所有者を確かめる）"

export HOME=/tmp
exec setpriv --reuid="$RUN_UID" --regid="$RUN_GID" --clear-groups --no-new-privs -- "$@"
