# Changelog — contract

Thay đổi của service này; mới nhất ở trên. `CHANGELOG.md` ở gốc repo là của phần nền (kéo từ repo
cha), không ghi vào đó để khỏi xung đột khi đồng bộ.

## Chưa phát hành

- `POST /contracts`, `GET /contracts`, `GET /contracts/{id}`, `PATCH /contracts/{id}`: soạn hợp
  đồng từ mẫu, mốc cắt từ quy trình của loại, chỉ thành viên xem (BR-A01), trần phạt 8% (BR-A05),
  sửa theo phiên bản; test HTTP `service/test/contracts.test.mjs`.
- `GET /templates`: 4 mẫu hợp đồng (thứ tự ký) và 4 quy trình mốc theo loại hợp đồng, nạp sẵn một
  lần lúc khởi động; test HTTP `service/test/templates.test.mjs`.
