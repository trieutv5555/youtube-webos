# Cập nhật khi tác giả YouTube AdFree ra bản mới

Làm trên trình duyệt, phần lớn thời gian là chờ. Nên dùng máy tính vì có bước giải nén file.

## Khi nào cần cập nhật

- Tác giả ra bản mới: xem tại <https://github.com/webosbrew/youtube-webos/releases>. Muốn GitHub tự báo thì mở <https://github.com/webosbrew/youtube-webos>, bấm **Watch**, **Custom**, tích **Releases**, rồi **Apply**.
- Quảng cáo hiện trở lại hoặc YouTube trên TV bị lỗi.

App đang chạy ổn thì không cần cập nhật ngay.

## Bước 1: Lấy mã mới của tác giả

1. Mở <https://github.com/trieutv5555/youtube-webos>.
2. Bấm **Sync fork**, rồi **Update branch**.

Nếu GitHub báo không có gì mới để cập nhật thì dừng ở đây.

Nếu hiện nút **Discard commits** thì **không bấm**. Nút đó xoá hết phần whitelist.

## Bước 2: Xem số phiên bản có tăng không

Mở <https://github.com/trieutv5555/youtube-webos/blob/main/package.json> và xem dòng `"version"`.

| `version` của tác giả | Bản của mình |
| --------------------- | ------------ |
| 0.5.3                 | 1.503.x      |
| 0.5.4                 | 1.504.x      |
| 0.6.0                 | 1.600.x      |

- **Số đã tăng** so với lần trước: sang bước 3.
- **Số chưa tăng:** phải tự tăng `revision`, nếu không kho sẽ báo trùng bản. Mở <https://github.com/trieutv5555/youtube-webos/edit/main/whitelist/package.json>, tăng số ở dòng `"revision"` thêm 1 (ví dụ `1` thành `2`), rồi bấm **Commit changes**.

## Bước 3: Chờ GitHub tạo file cài

1. Mở <https://github.com/trieutv5555/youtube-webos/actions/workflows/whitelist.yml>.
2. Chờ lần chạy trên cùng có dấu tích xanh, thường mất vài phút. Nếu không thấy lần chạy mới, bấm **Run workflow**.
3. Bấm vào lần chạy đó, kéo xuống mục **Artifacts**, tải **youtube_adfree_whitelist**.
4. Giải nén file `.zip`. Bên trong có hai file `.ipk`:
   - `youtube.leanback.v4_1.xxx.x_all.ipk`: app xem YouTube, **dùng file này**.
   - `vn.youtubewhitelist.setup_..._all.ipk`: app chọn kênh, bỏ qua.

Tệp `youtube_adfree_ipk` của workflow **Build & Test** là bản gốc, **không có whitelist**. Đừng lấy nhầm.

## Bước 4: Đưa lên kho Homebrew

1. Mở <https://github.com/trieutv5555/homebrew/upload/main/apps/youtube-adfree-whitelist>.
2. Kéo file `youtube.leanback.v4_...ipk` vào, bấm **Commit changes**.
3. Chờ khoảng 1 phút. Mở <https://github.com/trieutv5555/homebrew>, bảng **App trong kho** phải hiện số phiên bản mới.

Không cần xoá file cũ, kho tự xoá.

## Bước 5: Cập nhật trên TV

1. Thoát hẳn rồi mở lại **Homebrew Channel**.
2. Chọn **YouTube AdFree Whitelist**, bấm **Update**. Đừng chọn **YouTube AdFree** của tác giả, bản đó sẽ đè mất whitelist.
3. Mở YouTube, bấm nút xanh lá trên remote. Dòng cuối menu phải ghi đúng số phiên bản mới. Nếu vẫn là số cũ, rút điện TV 1 phút rồi cắm lại.
4. Thử trang chủ, mở một video, xem gợi ý có đúng kênh đó không.

Danh sách kênh vẫn còn. Nếu mất, mở app **YouTube Whitelist** rồi bấm OK, không cần thêm lại từ đầu.

## Khi gặp lỗi

| Hiện tượng                                            | Cách xử lý                                                                             |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Actions của `youtube-webos` báo đỏ                    | Tác giả đổi cách tổ chức app, phải sửa phần whitelist. TV vẫn dùng bản cũ bình thường. |
| Actions của `homebrew` báo đỏ, "có hai file cùng bản" | Xoá file `.ipk` vừa tải lên, tăng `revision` (bước 2) rồi làm lại từ bước 3.           |
| TV không thấy bản mới                                 | Chờ 5 phút, thoát hẳn Homebrew Channel rồi mở lại.                                     |
| Bản mới chạy lỗi                                      | Quay lại bản cũ, xem bên dưới.                                                         |

## Quay lại bản cũ

1. Mở <https://github.com/trieutv5555/homebrew/commits/main/apps/youtube-adfree-whitelist>, chọn lần cập nhật trước, bấm **Browse files**, vào `apps/youtube-adfree-whitelist` và tải file `.ipk` cũ về.
2. Trong thư mục `apps/youtube-adfree-whitelist` hiện tại, xoá file `.ipk` mới. Actions sẽ báo đỏ vì thư mục chưa có file `.ipk`, cứ bỏ qua.
3. Tải file `.ipk` cũ lên như bước 4.
4. Trên TV, gỡ **YouTube AdFree Whitelist** rồi cài lại từ Homebrew Channel. Sau đó mở app **YouTube Whitelist** và bấm OK để gửi lại danh sách kênh.
