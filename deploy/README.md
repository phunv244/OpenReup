# Tự chạy OpenReup Studio khi máy khởi động (systemd --user)

Không cần sudo. Unit chạy `node server.mjs` trong thư mục repo, nghe `127.0.0.1:3456`, tự chạy lại khi lỗi (tối đa 5 lần/5 phút).

## Cài

```bash
# Cài + enable, KHÔNG start (server cũ đang giữ cổng 3456 vẫn chạy nguyên)
deploy/install-user-service.sh --app-dir /var/www/html/myTool/OpenReup-main

# Xem trước unit sẽ cài, không ghi gì
deploy/install-user-service.sh --app-dir /var/www/html/myTool/OpenReup-main --dry-run
```

Bản cài nằm ở `~/.config/systemd/user/openreup.service`. Biến riêng (nếu có) đặt ở `~/.config/openreup/openreup.env` (ngoài repo, `chmod 600`); app không dùng `.env`.

Ví dụ chuyển dữ liệu và media ra ngoài repo (mỗi dòng `KEY=giá trị`, không dấu nháy), rồi `systemctl --user restart openreup.service`:

```
REUP_DATA_DIR=/đường/dẫn/openreup-data
REUP_MEDIA_ROOT=/đường/dẫn/openreup-media
```

`REUP_DATA_DIR` chứa DB và JSON dự án; `REUP_MEDIA_ROOT` chứa thư mục `downloads/`. Không đặt thì dùng `data/` và thư mục repo.

Unit ghi cố định đường dẫn `node` (nvm) lúc cài: gỡ hoặc nâng node nvm thì chạy lại `deploy/install-user-service.sh`.

## Chuyển server đang chạy sang unit (làm lúc restart lên commit mới)

```bash
# 1. Dừng tiến trình cũ (`npm start` / `node server.mjs` ngoài unit), chờ cổng 3456 trống
ss -ltnp 'sport = :3456'
# 2. Start bằng unit
systemctl --user start openreup.service
# Restart lên commit mới về sau
systemctl --user restart openreup.service
```

Không chạy song song `npm start` và unit: tiến trình sau sẽ lỗi EADDRINUSE.

## Kiểm

```bash
systemctl --user is-enabled openreup.service     # enabled
systemctl --user status openreup.service
journalctl --user -u openreup.service -n 50       # log
loginctl show-user "$USER" -p Linger              # yes = chạy từ lúc máy bật, không cần đăng nhập
curl -sI http://127.0.0.1:3456/ | head -1
```

## Linger

- `Linger=no`: unit chỉ chạy khi user đăng nhập (vào desktop/SSH), dừng khi đăng xuất hết phiên.
- `Linger=yes`: user manager chạy từ lúc máy khởi động, unit tự lên không cần đăng nhập.
- Bật/tắt: `loginctl enable-linger` / `loginctl disable-linger` (máy này polkit cho phép user tự bật cho chính mình, không cần sudo).

## Gỡ

```bash
systemctl --user disable --now openreup.service
rm ~/.config/systemd/user/openreup.service && systemctl --user daemon-reload
```
