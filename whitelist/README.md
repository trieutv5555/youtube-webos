# Whitelist cho YouTube AdFree

Thêm chế độ "chỉ kênh được duyệt" và giới hạn giờ xem mỗi ngày vào YouTube AdFree **mà không sửa mã của tác giả**. Mọi thứ nằm trong thư mục này; `build.mjs` gắn nó vào app đã build xong.

- `src/`: phần chạy trong YouTube. Chạy trước mã của YouTube AdFree, và không dùng gì của nó.
- `setup-app/`, `setup-service/`: app YouTube Whitelist để chọn kênh và đặt giờ xem bằng điện thoại. Là app riêng vì YouTube AdFree chạy ở chế độ `netcast`, không gọi được dịch vụ của TV.
- `test/`: kiểm thử, chạy sau khi build.

## Khi tác giả ra bản mới

Làm theo [HUONG-DAN-CAP-NHAT.md](HUONG-DAN-CAP-NHAT.md).

## Build trên máy

```
npm ci
node build.mjs              # dùng ../dist, tạo bằng pnpm run build
node build.mjs file.ipk     # hoặc gắn vào file .ipk của tác giả
npm test
```

Hai file .ipk nằm trong `out/`.
