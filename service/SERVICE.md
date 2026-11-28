# Service `contract`

Thẻ của service: AI và người đọc tệp này trước khi sửa mã. Chủ service cập nhật nó **trong cùng
commit** với mã theo luật ở mục 4 của `CLAUDE.md` (CI `pnpm check:docs` nhắc khi quên). Mẫu này nằm
trong khuôn; `scripts/new-service.sh` điền tên.

## Thông tin

| | |
| --- | --- |
| Chủ | TV2 – Bùi Duy Tuấn Anh (`tuananhuhuudu`) |
| Cổng mặc định | 3002 (`bootstrapService({ port: 3002 })`; trong compose là 3000) |
| Database | `contract` (tài khoản `contract`, `infra/postgres-init.sql`), `PG_SCHEMA=contract` |
| Gọi qua gateway | `/api/v1/templates`, `/api/v1/contracts` (`gateway/routes.json` của repo cha) |
| Thẻ nhiệm vụ | `docs/nhiem-vu/TV2.md` |

## Sơ đồ mã

Mỗi tệp trong `service/src` một dòng: làm gì. AI đọc bảng này thay vì mở từng tệp.

| Tệp | Làm gì |
| --- | --- |
| `main.ts` | Khởi động: `bootstrapService({ module, name, port })`; nạp mẫu (`TemplatesService.seed`) trước khi nhận request |
| `templates/seed.ts` | Dữ liệu nạp sẵn: 4 mẫu hợp đồng (thứ tự ký) và 4 quy trình mốc theo loại hợp đồng |
| `templates/templates.service.ts` | Nạp mẫu một lần (`seed`); đọc mẫu đang dùng và quy trình mốc người gọi được dùng (`list`) |
| `templates/templates.controller.ts` | `GET /templates` |
| `contracts/schedule.ts` | Tiền (chuỗi thập phân, tính bằng bigint) và hạn mốc: `shareOf`, `scheduleDueDates`, `cutMilestones` (mốc cuối nhận phần dư) |

## Sơ đồ luồng

Luồng chính của service (Mermaid). Sửa khi đổi luồng, thêm lời gọi sang service khác hoặc sự kiện.

```mermaid
sequenceDiagram
  participant W as Web (qua gateway)
  participant S as contract
  participant D as DB contract
  Note over S,D: Khởi động: nạp 4 mẫu hợp đồng, 4 quy trình mốc nếu chưa có
  W->>S: GET /templates (token)
  S->>D: đọc contract-templates, milestone-templates
  S-->>W: mẫu đang dùng + quy trình mốc (của OPS và của công ty người gọi)
```

## Dữ liệu sở hữu

Chỉ service này ghi các bảng (collection) dưới đây; service khác hỏi qua API hoặc sự kiện.

| Collection | Ý nghĩa | Khai báo trong `packages/contracts/resources.json`? |
| --- | --- | --- |
| contract-templates | Mẫu hợp đồng: thứ tự vai trò ký, điều khoản phạt và giá trị mặc định (4 mẫu nạp sẵn) | chưa |
| contract-drafts | Bản hợp đồng đang soạn, có phiên bản | chưa |
| milestone-templates | Quy trình mốc theo loại hợp đồng, mỗi bản ghi một quy trình kèm `stages` (4 quy trình nạp sẵn của `OPS`; bản sao riêng của công ty theo N2) | chưa |
| comments | Bình luận rà soát | chưa |
| confirmations | Xác nhận điều khoản của từng bên | chưa |

Bản dự kiến theo `docs/PHAN_TICH_THIET_KE.md` §3; chủ service sửa khi chốt.

## Endpoint

Chi tiết ở `service/openapi.yaml`. Mỗi endpoint có ít nhất một lỗi nghiệp vụ 4xx kèm mã.

| Phương thức, đường dẫn | Quyền | Lỗi nghiệp vụ |
| --- | --- | --- |
| `GET /templates` | đã đăng nhập | 401 `AUTHENTICATION_REQUIRED` |
| `POST /contracts` | `contracts:draft-write` (bên mua) | 409 `CONTRACT_TEMPLATE_UNAVAILABLE`, `VERSION_CONFLICT`; 422 `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT` (BR-A05), `PENALTY_INCONSISTENT`, `INVALID_DATES`, `INVALID_SIGNER`, `SIGNERS_BOTH_SIDES`, `SIGNER_COUNT` |
| `GET /contracts` | `contracts:read`, thành viên hợp đồng | 400 tham số sai |
| `GET /contracts/{id}` | thành viên hợp đồng | 404 `RECORD_NOT_FOUND` (BR-A01) |
| `PATCH /contracts/{id}` | `contracts:draft-write` | 409 `CONTRACT_LOCKED`, `VERSION_CONFLICT`; 422 như `POST` |
| `PUT /contracts/{id}/milestones` | `contracts:digitize` | 422 `PAYMENT_SPLIT_INVALID` (BR-A03), `MILESTONE_DATES_INVALID` (BR-A04), `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT` (BR-A05), `MILESTONE_EDIT_INVALID`, `INVALID_EVENTS`; 409 `CONTRACT_LOCKED`, `VERSION_CONFLICT` |
| `PUT /contracts/{id}/members` | `contracts:draft-write` | 422 `EXECUTOR_MISSING` (BR-A06), `SOD_CONFLICT` (BR-A07), `INVALID_MEMBER`; 409 `CONTRACT_LOCKED`, `VERSION_CONFLICT` |
| `POST /contracts/{id}/transitions` | theo hành động và bên; `LOCK`, `UNLOCK`, `ACTIVATE` do signing gọi | 409 `INVALID_TRANSITION` (BR-A02), `CONFIRMATION_RESET` (BR-A08), `VERSION_CONFLICT`; 403 `FORBIDDEN`; 422 `REASON_REQUIRED` |
| `GET /contracts/{id}/comments` | thành viên | 404 (BR-A01) |
| `POST /contracts/{id}/comments` | thành viên | 409 `CONTRACT_LOCKED` |

Chi tiết (schema, hành động chuyển trạng thái) ở `openapi.yaml`. Mã lỗi theo `docs/PHAN_TICH_THIET_KE.md`
§4; mã cũ của CodeCash tương ứng: `PENALTY_OVER_LEGAL_CAP` → `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT`,
`PERCENT_TOTAL` → `PAYMENT_SPLIT_INVALID`, `DUE_DATE_OUT_OF_RANGE` → `MILESTONE_DATES_INVALID`
(chờ nhóm trưởng chốt giữ bộ nào).

## Sự kiện

| Phát | Nhận |
| --- | --- |

## Nguồn CodeCash

Tệp trong `../codecash` chuyển vào service này (xem `docs/DOI_CHIEU_CODECASH.md`), và đã chuyển chưa.

| Tệp cũ | Sang | Trạng thái |
| --- | --- | --- |
| `apps/api/src/domain/contract-templates.ts` (`initialContractTemplates`) | `templates/seed.ts` | đã chuyển (dữ liệu mẫu); kiểm mẫu khi quản trị sửa chưa chuyển |
| `apps/api/src/domain/templates.ts` (`deriveStages`) | `templates/seed.ts` | đã chuyển kết quả: 4 quy trình tính sẵn từ Data Pack |
| `apps/api/src/domain/templates.ts` (`shareOf`, `toCents`, `fromCents`, `scheduleDueDates`) | `contracts/schedule.ts` | đã chuyển |

## Rà soát nghiệp vụ

Chỗ mã cũ lệch, thiếu so với `../codecash/docs/NGHIEP_VU.md`, và đã xử lý thế nào.

- Quy trình mốc: mã cũ tính các giai đoạn từ `milestones.csv` mỗi lần khởi động; ở đây kết quả
  được tính một lần và ghi thẳng vào `seed.ts` (tỷ lệ phổ biến nhất, số ngày trung vị, như
  `deriveStages`). Cả 4 quy trình tổng 100,00% (NGHIEP_VU.md: tổng `payment_percent` = 100%).
- Ân hạn, phạt, trần ở Data Pack có ở cả hợp đồng và từng mốc; với 220 mốc có phạt, giá trị ở mốc
  luôn bằng giá trị ở hợp đồng, nên mẫu giữ một bộ điều khoản phạt cho cả hợp đồng như mã cũ.

## Cải tiến so với CodeCash

Những gì làm khác hoặc tốt hơn bản cũ, và vì sao (dùng cho báo cáo).

- Service không cần Data Pack để chạy: quy trình mốc là dữ liệu nạp sẵn, không đọc CSV lúc khởi
  động.
- `GET /templates` chỉ trả quy trình của `OPS` và của chính công ty người gọi, sẵn cho mẫu riêng
  của doanh nghiệp (N2) mà không lộ mẫu của công ty khác.
