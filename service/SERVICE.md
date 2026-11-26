# Service `contract`

Thẻ của service: AI và người đọc tệp này trước khi sửa mã. Chủ service cập nhật nó **trong cùng
commit** với mã theo luật ở mục 4 của `CLAUDE.md` (CI `pnpm check:docs` nhắc khi quên). Mẫu này nằm
trong khuôn; `scripts/new-service.sh` điền tên.

## Thông tin

| | |
| --- | --- |
| Chủ | TV2 (điền tên, tài khoản GitHub) |
| Cổng mặc định | 3002 (`bootstrapService({ port: 3002 })`; trong compose là 3000) |
| Database | `contract` (tài khoản `contract`, `infra/postgres-init.sql`), `PG_SCHEMA=contract` |
| Gọi qua gateway | `/api/v1/templates`, `/api/v1/contracts` (`gateway/routes.json` của repo cha) |
| Thẻ nhiệm vụ | `docs/nhiem-vu/TV2.md` |

## Sơ đồ mã

Mỗi tệp trong `service/src` một dòng: làm gì. AI đọc bảng này thay vì mở từng tệp.

| Tệp | Làm gì |
| --- | --- |
| `main.ts` | Khởi động: `bootstrapService({ module, name, port })` |

## Sơ đồ luồng

Luồng chính của service (Mermaid). Sửa khi đổi luồng, thêm lời gọi sang service khác hoặc sự kiện.

```mermaid
sequenceDiagram
  participant W as Web (qua gateway)
  participant S as service
  W->>S: (endpoint)
  S-->>W: (kết quả)
```

## Dữ liệu sở hữu

Chỉ service này ghi các bảng (collection) dưới đây; service khác hỏi qua API hoặc sự kiện.

| Collection | Ý nghĩa | Khai báo trong `packages/contracts/resources.json`? |
| --- | --- | --- |
| contract-templates | Mẫu hợp đồng, các giai đoạn mốc theo loại | chưa |
| contract-drafts | Bản hợp đồng đang soạn, có phiên bản | chưa |
| milestone-templates | Mốc dự kiến của bản nháp | chưa |
| comments | Bình luận rà soát | chưa |
| confirmations | Xác nhận điều khoản của từng bên | chưa |

Bản dự kiến theo `docs/PHAN_TICH_THIET_KE.md` §3; chủ service sửa khi chốt.

## Endpoint

Chi tiết ở `service/openapi.yaml`. Mỗi endpoint có ít nhất một lỗi nghiệp vụ 4xx kèm mã.

| Phương thức, đường dẫn | Quyền | Lỗi nghiệp vụ |
| --- | --- | --- |
| `GET /templates` | đã đăng nhập |  |
| `POST /contracts` | `contracts:create` | 422 `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT` |
| `GET /contracts, GET /contracts/{id}` | thành viên hợp đồng | 404 (BR-A01) |
| `PATCH /contracts/{id}` | người soạn | 409 `CONTRACT_LOCKED`, `VERSION_CONFLICT` |
| `PUT /contracts/{id}/milestones` | người soạn | 422 BR-A03…A05 |
| `PUT /contracts/{id}/members` | người soạn | 422 BR-A06, A07 |
| `POST /contracts/{id}/transitions` | theo hành động | 409 `INVALID_TRANSITION`, `CONFIRMATION_RESET` |
| `POST /contracts/{id}/comments` | thành viên | 409 khi đã khoá |

Bản dự kiến theo `docs/PHAN_TICH_THIET_KE.md` §6 (chưa làm); `openapi.yaml` là bản chi tiết.

## Sự kiện

| Phát | Nhận |
| --- | --- |

## Nguồn CodeCash

Tệp trong `../codecash` chuyển vào service này (xem `docs/DOI_CHIEU_CODECASH.md`), và đã chuyển chưa.

| Tệp cũ | Sang | Trạng thái |
| --- | --- | --- |

## Rà soát nghiệp vụ

Chỗ mã cũ lệch, thiếu so với `../codecash/docs/NGHIEP_VU.md`, và đã xử lý thế nào.

## Cải tiến so với CodeCash

Những gì làm khác hoặc tốt hơn bản cũ, và vì sao (dùng cho báo cáo).
