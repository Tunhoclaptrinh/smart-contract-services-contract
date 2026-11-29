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
| `templates/templates.service.ts` | Nạp mẫu một lần (`seed`); đọc mẫu đang dùng và quy trình mốc người gọi được dùng (`list`); tra một mẫu (`activeTemplate`), quy trình chuẩn của một loại (`standardWorkflow`) |
| `templates/templates.controller.ts` | `GET /templates` |
| `contracts/schedule.ts` | Tiền (chuỗi thập phân, tính bằng bigint) và hạn mốc: `shareOf`, `scheduleDueDates`, `cutMilestones` (mốc cuối nhận phần dư) |
| `contracts/milestones.ts` | Sửa mốc bằng tay: kiểm BR-A03 (tổng 100,00%), BR-A04 (hạn trong thời hạn, không giảm), đủ mốc của quy trình (`milestoneProblems`); áp thay đổi, tính lại tiền (`applyMilestoneEdits`) |
| `contracts/members.ts` | Thành viên và nhiệm vụ trên từng mốc: chứng từ thuộc bên nào (`EVENT_SIDE`), kiểm danh sách thành viên (`memberProblems`), BR-A06 mốc nào cũng có người thực hiện, chứng từ đúng bên (`executorProblems`), BR-A07 không vừa thực hiện vừa duyệt một mốc (`sodProblems`) |
| `contracts/transitions.ts` | Máy trạng thái hợp đồng (BR-A02): bảng (trạng thái, hành động) được phép, ai làm (`TRANSITIONS`), `canTransition`, `actionsFrom` cho nút trên web |
| `contracts/review.ts` | Điều kiện gửi rà soát (`reviewProblems`): kiểm lại mốc (BR-A03, BR-A04), nhiệm vụ (BR-A06, BR-A07), 1–4 người ký và người ký là thành viên đúng bên |
| `contracts/events.ts` | Sự kiện phát ra khi chuyển trạng thái (`transitionEvents`): `contract.review_requested` khi gửi rà soát, `contract.agreed` khi hai bên xác nhận |
| `contracts/legal.ts` | Hồ sơ pháp lý theo loại hợp đồng (P1): trần phạt, căn cứ luật (`LEGAL_PROFILES`, `legalProfileOf`); BR-A05 kiểm trần theo hồ sơ (`penaltyCapProblems`) |
| `contracts/errors.ts` | Mã lỗi nghiệp vụ của service (`CODES`) và lỗi 422 kèm mọi trường (`unprocessable`) |
| `contracts/dto.ts` | Thân request `/contracts` (class-validator): tạo, sửa, lọc danh sách, sửa mốc, thành viên, chuyển trạng thái, bình luận |
| `contracts/contracts.service.ts` | Tạo từ mẫu, danh sách, xem (BR-A01 `canSee`), sửa có phiên bản, sửa mốc (`updateMilestones`), thành viên (`updateMembers`), chuyển trạng thái (`transition`), bình luận (`comments`, `comment`); kiểm điều khoản bằng `draftProblems` của chassis và luật người ký |
| `contracts/contracts.controller.ts` | `POST /contracts`, `GET /contracts`, `GET /contracts/{id}`, `PATCH /contracts/{id}`, `PUT /contracts/{id}/milestones`, `PUT /contracts/{id}/members` |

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
  W->>S: POST /contracts (mẫu, loại, giá trị, thời hạn)
  S->>D: đọc mẫu + quy trình mốc của loại
  Note over S: kiểm điều khoản (trần 8%, ngày, người ký); chép mẫu (templateSnapshot); cắt mốc
  S->>D: ghi contract-drafts (DRAFT, version 1) + nhật ký CREATE
  S-->>W: 201 hợp đồng
  W->>S: PATCH /contracts/{id} (version đã đọc)
  S->>D: ghi version + 1, xoá xác nhận, cắt lại mốc nếu đổi loại/thời hạn/giá trị
  S-->>W: 200 / 409 VERSION_CONFLICT / 422
  W->>S: POST /contracts/{id}/transitions SUBMIT_REVIEW (bên mua)
  Note over S: kiểm lại mốc, nhiệm vụ, người ký (reviewProblems)
  S->>D: một giao dịch: state IN_REVIEW + outbox contract.review_requested + nhật ký
  W->>S: CONFIRM (mỗi bên, cùng version)
  S->>D: đủ hai bên: state AGREED + outbox contract.agreed
  participant B as bus
  D-->>B: OutboxRelay đẩy outbox lên bus (khi có BUS_URL) → audit
  Note over S: signing (TV3) gọi LOCK, UNLOCK, ACTIVATE bằng token người ký
```

## Dữ liệu sở hữu

Chỉ service này ghi các bảng (collection) dưới đây; service khác hỏi qua API hoặc sự kiện.

| Collection | Ý nghĩa | Khai báo trong `packages/contracts/resources.json`? |
| --- | --- | --- |
| contract-templates | Mẫu hợp đồng: thứ tự vai trò ký, điều khoản phạt và giá trị mặc định (4 mẫu nạp sẵn) | chưa |
| contract-drafts | Hợp đồng từ lúc soạn: điều khoản, `state`, `version`, `templateSnapshot`, mảng `milestones`, `signers`, `members`, `confirmations` | có (phần nền khai báo sẵn; bản ghi mang `origin: APP` nên CRUD chung không sửa, xoá được) |
| milestone-templates | Quy trình mốc theo loại hợp đồng, mỗi bản ghi một quy trình kèm `stages` (4 quy trình nạp sẵn của `OPS`; bản sao riêng của công ty theo N2) | có (phần nền khai báo sẵn) |
| comments | Bình luận rà soát, mỗi bình luận một bản ghi (`contractId`, `userId`, `party`, `text`), chỉ thêm | không, cố ý: khai báo thì CRUD chung `/resources/comments` cho đọc bình luận mọi hợp đồng, bỏ qua BR-A01 |
| confirmations | Xác nhận điều khoản của từng bên | chưa |

Bản dự kiến theo `docs/PHAN_TICH_THIET_KE.md` §3; chủ service sửa khi chốt.

## Endpoint

Chi tiết ở `service/openapi.yaml`. Mỗi endpoint có ít nhất một lỗi nghiệp vụ 4xx kèm mã.

| Phương thức, đường dẫn | Quyền | Lỗi nghiệp vụ |
| --- | --- | --- |
| `GET /templates` | đã đăng nhập | 401 `AUTHENTICATION_REQUIRED` |
| `POST /contracts` | `contracts:draft-write` (bên mua) | 403 `PERMISSION_DENIED`; 409 `CONTRACT_TEMPLATE_UNAVAILABLE`, `VERSION_CONFLICT`, `WORKFLOW_UNAVAILABLE`; 422 `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT` (BR-A05), `PENALTY_INCONSISTENT`, `INVALID_DATES`, `INVALID_SIGNER`, `SIGNERS_BOTH_SIDES`, `SIGNER_COUNT`, `INVALID_SUPPLIER` |
| `GET /contracts` | `contracts:read`, thành viên hợp đồng | 400 tham số sai |
| `GET /contracts/{id}` | thành viên hợp đồng | 404 `RECORD_NOT_FOUND` (BR-A01) |
| `PATCH /contracts/{id}` | `contracts:draft-write` | 409 `CONTRACT_LOCKED`, `VERSION_CONFLICT`; 422 như `POST` |
| `PUT /contracts/{id}/milestones` | `contracts:digitize` (bên mua) | 400 chứng từ không thuộc danh sách; 422 `PAYMENT_SPLIT_INVALID` (BR-A03), `MILESTONE_DATES_INVALID` (BR-A04), `MILESTONE_EDIT_INVALID`; 409 `CONTRACT_LOCKED`, `VERSION_CONFLICT` |
| `PUT /contracts/{id}/members` | `contracts:draft-write` (bên mua) | 403 `PERMISSION_DENIED`; 422 `EXECUTOR_MISSING`, `EVENT_WRONG_SIDE` (BR-A06), `SOD_CONFLICT` (BR-A07), `INVALID_MEMBER`; 409 `CONTRACT_LOCKED`, `VERSION_CONFLICT` |
| `POST /contracts/{id}/transitions` | `contracts:read`, rồi theo hành động: `SUBMIT_REVIEW`, `CANCEL` bên mua có `contracts:draft-write`; `REQUEST_CHANGES` bên bán; `CONFIRM` thành viên mỗi bên; `LOCK`, `UNLOCK`, `ACTIVATE` do signing gọi bằng token của thành viên có `signing:sign` hoặc `signing:cancel` | 409 `INVALID_TRANSITION` (BR-A02), `CONFIRMATION_RESET` (BR-A08), `VERSION_CONFLICT`; 403 `PERMISSION_DENIED`; 422 như `PUT` mốc, thành viên khi gửi rà soát, `SIGNER_COUNT`, `INVALID_SIGNER`, `REASON_REQUIRED` |
| `GET /contracts/{id}/comments` | `contracts:read`, thành viên | 404 `RECORD_NOT_FOUND` (BR-A01) |
| `POST /contracts/{id}/comments` | `contracts:read`, thành viên | 400 nội dung rỗng; 404 (BR-A01); 409 `CONTRACT_LOCKED` (từ AGREED, đã huỷ) |

Chi tiết (schema, hành động chuyển trạng thái) ở `openapi.yaml`. Mã lỗi theo `docs/PHAN_TICH_THIET_KE.md`
§4; mã cũ của CodeCash tương ứng: `PENALTY_OVER_LEGAL_CAP` → `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT`,
`PERCENT_TOTAL` → `PAYMENT_SPLIT_INVALID`, `DUE_DATE_OUT_OF_RANGE` → `MILESTONE_DATES_INVALID`
(chờ nhóm trưởng chốt giữ bộ nào). Đã làm: `GET /templates`, `POST /contracts`, `GET /contracts`,
`GET /contracts/{id}`, `PATCH /contracts/{id}`, `PUT /contracts/{id}/milestones`, `PUT /contracts/{id}/members`, `POST /contracts/{id}/transitions`
(đủ 7 hành động), `GET`, `POST /contracts/{id}/comments`.

## Sự kiện

| Phát | Nhận |
| --- | --- |
| `contract.review_requested` `{ contractId, partyId }` (gửi rà soát, `partyId` là bên bán được mời rà soát) → audit | không nhận sự kiện nào; signing đọc `GET /contracts/{id}` |
| `contract.agreed` `{ contractId }` (hai bên xác nhận, IN_REVIEW → AGREED) → audit (`events.json`; signing nghe được nếu cần) | |

## Nguồn CodeCash

Tệp trong `../codecash` chuyển vào service này (xem `docs/DOI_CHIEU_CODECASH.md`), và đã chuyển chưa.

| Tệp cũ | Sang | Trạng thái |
| --- | --- | --- |
| `apps/api/src/domain/contract-templates.ts` (`initialContractTemplates`) | `templates/seed.ts` | đã chuyển (dữ liệu mẫu); kiểm mẫu khi quản trị sửa chưa chuyển |
| `apps/api/src/domain/templates.ts` (`deriveStages`) | `templates/seed.ts` | đã chuyển kết quả: 4 quy trình tính sẵn từ Data Pack |
| `apps/api/src/domain/templates.ts` (`shareOf`, `toCents`, `fromCents`, `scheduleDueDates`) | `contracts/schedule.ts` | đã chuyển |
| `apps/api/src/domain/contract-templates.ts` (`templateSnapshot`) | `contracts/contracts.service.ts` (`create`) | đã chuyển: `CONTRACT_TEMPLATE_UNAVAILABLE`, `VERSION_CONFLICT` |
| `apps/api/src/domain/drafts.ts` (lưu bản nháp, `signerProblem`, cắt mốc) | `contracts/contracts.service.ts` | một phần: tạo, xem, sửa; mốc, thành viên, chuyển trạng thái ở việc 6–7 |

## Rà soát nghiệp vụ

Chỗ mã cũ lệch, thiếu so với `../codecash/docs/NGHIEP_VU.md`, và đã xử lý thế nào.

- Quy trình mốc: mã cũ tính các giai đoạn từ `milestones.csv` mỗi lần khởi động; ở đây kết quả
  được tính một lần và ghi thẳng vào `seed.ts` (tỷ lệ phổ biến nhất, số ngày trung vị, như
  `deriveStages`). Cả 4 quy trình tổng 100,00% (NGHIEP_VU.md: tổng `payment_percent` = 100%).
- Ân hạn, phạt, trần ở Data Pack có ở cả hợp đồng và từng mốc; với 220 mốc có phạt, giá trị ở mốc
  luôn bằng giá trị ở hợp đồng, nên mẫu giữ một bộ điều khoản phạt cho cả hợp đồng như mã cũ.
- Hạn mốc bảo hành: mã cũ để trống cho đến khi người soạn xác nhận lúc số hoá; ở đây mốc nào
  cũng có hạn đề xuất theo lịch chuẩn, người soạn sửa ở `PUT /contracts/{id}/milestones` (việc 6).
- Sửa mốc giữ đúng số mốc và loại mốc của quy trình (mỗi `sequence` một lần, không thêm, không bớt),
  như `checkMilestoneEdits` của mã cũ. Đổi loại, thời hạn hay giá trị ở `PATCH` thì cắt lại mốc từ
  quy trình, bỏ phần đã sửa tay (mã cũ cũng xoá `milestoneEdits` khi đổi quy trình, thời hạn), và
  bỏ nhiệm vụ của thành viên trên mốc không còn trong quy trình mới.
- P1, BR-A05: trần phạt lấy từ hồ sơ pháp lý của loại hợp đồng (`legal.ts`), không dùng số 8% cố
  định của chassis; cả 4 loại đều là thương mại (`COMMERCIAL`, Điều 301) nên kết quả như cũ. Hồ sơ
  lưu ở `legalProfile` của hợp đồng (gói hợp đồng v1 có trường này), đổi loại thì cập nhật lại.
  Hồ sơ dân sự (cảnh báo, không chặn) hay xây dựng vốn nhà nước (12%) chưa làm, vì chưa có loại
  hợp đồng nào dùng.
- P2, lãi chậm trả (Điều 306): hợp đồng chỉ giữ điều khoản (`paymentTermDays`, `latePaymentRatePct`
  mỗi năm), payment (TV5) tính lãi. Bản nháp mới đề xuất 30 ngày, 10,00%/năm như mã cũ
  (`late-payment.ts`); gửi `null` cả hai thì hợp đồng không có điều khoản này. Lãi suất được chuẩn
  hoá hai chữ số thập phân (`"7.5"` → `"7.50"`).
- BR-A05 không kiểm ở `PUT /milestones`: mốc chỉ bật, tắt phạt (`latePenalty`); mức phạt, trần là
  của hợp đồng, kiểm ở `POST`, `PATCH`.
- Hạn mốc bắt buộc có: mã cũ cho để trống (`dueDate: null`, giữ mốc lại đến khi sửa đổi); ở đây mốc
  luôn có hạn đề xuất nên không cần trạng thái "chưa có hạn".
- Thành viên gán nhiệm vụ theo từng người (`userId`), chưa theo chức vụ; đã báo nhóm trưởng. Gói
  hợp đồng v1 cũng ghi thành viên theo người.
- BR-A06 "mỗi loại chứng từ thuộc đúng một bên": bên của từng loại lấy từ policy của engine cũ
  (`AUTHORITY`, `case4_btc.json`); thêm mã `EVENT_WRONG_SIDE` (thiết kế chỉ có `EXECUTOR_MISSING`)
  để web báo đúng lỗi.
- Chưa kiểm người được gán có thuộc đúng công ty, vì contract không gọi identity (TV2.md); người
  ký có là thành viên không sẽ kiểm khi gửi rà soát (việc 7).
- Người ký: bản nháp được phép chưa có người ký; đủ 1–4 người, có cả hai bên được kiểm khi gửi
  rà soát (việc 7). Người ký có thuộc công ty không cần dữ liệu của identity, chưa kiểm.
- Chuyển trạng thái không tăng `version`: version đánh dấu bản điều khoản, chỉ sửa điều khoản mới
  tăng (và xoá xác nhận, BR-A08). Bên của người gọi suy từ công ty trong token (công ty bên mua hay
  `supplierId`), không lấy `party` khai trong danh sách thành viên.
- BR-A08: mỗi bên một xác nhận, gắn `contractVersion`; xác nhận lại thì thay xác nhận cũ của bên đó;
  đủ hai bên thì `AGREED`. Xác nhận với version cũ trả 409 `CONFIRMATION_RESET` (người đó đọc lại
  điều khoản mới). Thành viên nào của bên đó cũng xác nhận được, chưa giới hạn theo vai trò.
- `LOCK`, `UNLOCK`, `ACTIVATE`: signing (TV3) chuyển tiếp token của người ký hoặc người mở phiên
  ký, nên contract kiểm người đó là thành viên có `signing:sign` hoặc `signing:cancel`; chưa có
  token riêng giữa service. Cần chốt với TV3.
- Gửi rà soát kiểm lại toàn bộ (mốc, nhiệm vụ, 1–4 người ký) vì bản nháp được lưu dở; người ký phải
  là thành viên đúng bên (mã cũ không kiểm).
- Sự kiện ghi vào `outbox` trong cùng giao dịch với bước chuyển: bước bị từ chối thì không có sự
  kiện, ghi xong mà relay chưa đẩy thì lần sau đẩy tiếp. `UNLOCK` (SIGNING → AGREED) không phát lại
  `contract.agreed` vì đó là bù trừ của signing; `contract.activated` do signing phát.
- BR-A01: bên bán thấy hợp đồng từ lần gửi rà soát đầu (`sentForReview`), không dựa vào `state`:
  bản nháp bị huỷ trước khi gửi có `state` CANCELLED nhưng bên bán chưa từng được xem.
- BR-A01 chặt hơn mã cũ: mã cũ cho cả công ty bên mua xem bản nháp (`contracts:read` phạm vi
  `org`); ở đây chỉ thành viên hợp đồng xem được, như `PHAN_TICH_THIET_KE.md` §4.
- Cần nhóm trưởng xem: `packages/contracts` (phần nền) cho CONTRACT_OWNER, LEGAL_REVIEWER đọc và
  tạo `contract-drafts` qua CRUD chung `/resources/contract-drafts`. Đường đó bỏ qua BR-A01 khi đọc
  và bỏ qua mọi kiểm tra khi tạo; sửa, xoá đã bị chặn nhờ `origin: APP`. Đề xuất bỏ các quyền
  `contract-drafts:*` của CRUD chung ở repo cha.
- Mã hợp đồng (D5) dạng `<mã tổ chức>-<năm>-<số>`, ví dụ `B010-2026-0001`: token chỉ có mã tổ chức,
  chưa có mã viết tắt của công ty như `NOVA`.

## Cải tiến so với CodeCash

Những gì làm khác hoặc tốt hơn bản cũ, và vì sao (dùng cho báo cáo).

- Service không cần Data Pack để chạy: quy trình mốc là dữ liệu nạp sẵn, không đọc CSV lúc khởi
  động.
- `GET /templates` chỉ trả quy trình của `OPS` và của chính công ty người gọi, sẵn cho mẫu riêng
  của doanh nghiệp (N2) mà không lộ mẫu của công ty khác.
- Tổng tiền các mốc luôn đúng bằng giá trị hợp đồng: mốc cuối nhận phần dư sau khi làm tròn.
- Sửa hợp đồng kiểm `version` hai lần (trước và trong giao dịch), hai người sửa cùng lúc thì người
  sau nhận 409 thay vì ghi đè; mỗi lần sửa xoá các xác nhận đã có (BR-A08).
- Lỗi điều khoản trả 422 kèm mọi trường sai một lần (`errors[]`), form đánh dấu được hết.
