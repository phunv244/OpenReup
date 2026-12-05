#!/usr/bin/env bash
# Cài unit systemd --user cho OpenReup Studio. Không cần sudo.
# Mặc định: chỉ cài + enable (tự chạy khi user manager khởi động), KHÔNG start/restart server đang chạy.
#   deploy/install-user-service.sh [--app-dir DIR] [--start] [--dry-run]
#     --app-dir DIR  thư mục repo dùng để chạy (mặc định: repo chứa script này)
#     --start        start unit ngay (chỉ dùng khi cổng 3456 đã trống)
#     --dry-run      chỉ in unit sẽ cài, không ghi gì
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
START=0; DRY=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --app-dir) APP_DIR="$(cd "$2" && pwd)"; shift 2 ;;
    --start) START=1; shift ;;
    --dry-run) DRY=1; shift ;;
    *) echo "Tham số lạ: $1" >&2; exit 2 ;;
  esac
done

UNIT=openreup.service
TEMPLATE="$(dirname "${BASH_SOURCE[0]}")/systemd/${UNIT}.in"
DEST_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

[[ -f "$APP_DIR/server.mjs" ]] || { echo "Không thấy $APP_DIR/server.mjs" >&2; exit 1; }
NODE_BIN="$(command -v node || true)"
[[ -x "$NODE_BIN" ]] || { echo "Không tìm thấy node trong PATH" >&2; exit 1; }
NODE_BIN="$(readlink -f "$NODE_BIN")"
# PATH tối thiểu cho tiến trình con: node, ffmpeg (~/.local/bin), python/.venv do config.mjs tự thêm.
PATH_ENV="$(dirname "$NODE_BIN"):$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:/snap/bin"

render() {
  sed -e "s|@APP_DIR@|$APP_DIR|g" -e "s|@NODE_BIN@|$NODE_BIN|g" -e "s|@PATH_ENV@|$PATH_ENV|g" "$TEMPLATE"
}

if [[ $DRY -eq 1 ]]; then render; exit 0; fi

mkdir -p "$DEST_DIR"
render > "$DEST_DIR/$UNIT.tmp"
mv "$DEST_DIR/$UNIT.tmp" "$DEST_DIR/$UNIT"
systemd-analyze --user verify "$DEST_DIR/$UNIT"
systemctl --user daemon-reload
systemctl --user enable "$UNIT"

if [[ $START -eq 1 ]]; then
  if ss -ltn "sport = :3456" | grep -q LISTEN; then
    echo "Cổng 3456 đang có tiến trình nghe: không start. Dừng tiến trình cũ trước." >&2; exit 1
  fi
  systemctl --user start "$UNIT"
fi

echo "Đã cài $DEST_DIR/$UNIT (enabled: $(systemctl --user is-enabled "$UNIT"), active: $(systemctl --user is-active "$UNIT" || true))"
echo "Linger: $(loginctl show-user "$USER" -p Linger --value) (yes = chạy từ lúc máy khởi động, không cần đăng nhập)"
