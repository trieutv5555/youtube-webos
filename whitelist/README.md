# Whitelist cho YouTube AdFree

Thêm chế độ "chỉ kênh được duyệt" vào YouTube AdFree **mà không sửa mã của tác giả**. Mọi thứ nằm trong thư mục này; `build.mjs` gắn nó vào app đã build xong.

- `src/`: phần chạy trong YouTube. Chạy trước mã của YouTube AdFree, và không dùng gì của nó.
- `setup-app/`, `setup-service/`: app YouTube Whitelist để chọn kênh bằng điện thoại. Là app riêng vì YouTube AdFree chạy ở chế độ `netcast`, không gọi được dịch vụ của TV.
- `test/`: kiểm thử, chạy sau khi build.

## Khi tác giả ra bản mới

1. Trong repo trên GitHub, bấm **Sync fork**, rồi **Update branch**.
2. Chờ workflow **YouTube AdFree Whitelist** trong tab Actions chạy xong, tải `youtube_adfree_whitelist` về và giải nén.
3. Tải file `youtube.leanback.v4_..._all.ipk` lên [kho homebrew](https://github.com/trieutv5555/homebrew).

Số phiên bản tự tăng theo bản của tác giả: 0.5.3 thành `1.503.x`, 0.5.4 thành `1.504.x`. Khi sửa whitelist thì tăng `revision` trong `package.json`.

## Build trên máy

```
npm ci
node build.mjs              # dùng ../dist, tạo bằng pnpm run build
node build.mjs file.ipk     # hoặc gắn vào file .ipk của tác giả
npm test
```

Hai file .ipk nằm trong `out/`.
