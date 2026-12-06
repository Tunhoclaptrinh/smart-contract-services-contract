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
| `main.ts` | Khởi động: `bootstrapService({ module, name, port })`; nạp mẫu (`TemplatesService.seed`) và đổi tiền đã lưu theo triệu sang đồng (`ContractsService.upgradeStoredMoney`) trước khi nhận request |
| `templates/seed.ts` | 4 mẫu thứ tự ký và 4 quy trình theo loại, mỗi mẫu khai báo ruleSetId/ruleSetVersion |
| `templates/rule-sets.ts` | ID bộ luật theo loại trong Data Pack, kiểm metadata release (`configuredRuleSet`), bổ sung metadata còn thiếu ở template cũ mà không ghi đè cấu hình |
| `templates/dto.ts` | Thân request quản trị mẫu (class-validator): thêm (`CreateTemplateDto`), sửa có phiên bản (`UpdateTemplateDto`), xem cả mẫu đã ngừng (`ListTemplatesDto`) |
| `templates/templates.service.ts` | Nạp mẫu một lần (`seed`); đọc mẫu đang dùng và quy trình mốc người gọi được dùng (`list`, quản trị xem cả mẫu đã ngừng); quản trị thêm, sửa mẫu (`create`, `update`: tiền theo đồng, trần phạt BR-A05, bộ luật cùng loại); tra một mẫu (`activeTemplate`), quy trình chuẩn của một loại (`standardWorkflow`), `resolveRuleSet` theo loại/mẫu/tổ chức |
| `templates/templates.controller.ts` | `GET /templates`, `POST /templates`, `PATCH /templates/{id}` |
| `contracts/money.ts` | Tiền theo đồng đầy đủ bằng hàm chung `money.ts` của chassis: chia giá trị theo tỷ lệ (`splitVnd`, mốc cuối nhận phần dư); đổi bản ghi cũ lưu theo triệu sang đồng (`upgradeContractMoney`, `upgradeTemplateMoney`, `millionToVnd`) |
| `contracts/schedule.ts` | Tỷ lệ (chuỗi thập phân, tính bằng bigint) và hạn mốc: `scheduleDueDates`, `cutMilestones` (tiền từng mốc chia theo tỷ lệ, mốc cuối nhận phần dư) |
| `contracts/milestones.ts` | Sửa mốc bằng tay: kiểm BR-A03 (tổng 100,00%), BR-A04 (hạn trong thời hạn, không giảm), đủ mốc của quy trình (`milestoneProblems`); áp thay đổi, tính lại tiền (`applyMilestoneEdits`) |
| `contracts/members.ts` | Thành viên và nhiệm vụ trên từng mốc: chứng từ thuộc bên nào (`EVENT_SIDE`), kiểm danh sách thành viên và vai trò đúng bên (`memberProblems`, `ROLE_PARTY`), BR-A06 mốc nào cũng có người thực hiện, mỗi bên có chứng từ trong mốc có người thực hiện, chứng từ đúng bên (`executorProblems`), BR-A07 không vừa thực hiện vừa duyệt một mốc (`sodProblems`) |
| `contracts/transitions.ts` | Máy trạng thái hợp đồng (BR-A02): bảng (trạng thái, hành động) được phép, ai làm (`TRANSITIONS`), `canTransition`, `actionsFrom` cho nút trên web |
| `contracts/review.ts` | Điều kiện gửi rà soát (`reviewProblems`): kiểm lại mốc (BR-A03, BR-A04), nhiệm vụ (BR-A06, BR-A07), 1–4 người ký, người ký là thành viên đúng bên và theo thứ tự vai trò ký của mẫu (`SIGNER_ORDER_MISMATCH`), mỗi vai trò duyệt mốc của chính sách phê duyệt có người bên mua giữ (`APPROVAL_ROLE_MISSING`, `APPROVAL_ROLES` trong `package.ts`) |
| `contracts/events.ts` | Sự kiện phát ra khi chuyển trạng thái (`transitionEvents`): `contract.review_requested` khi gửi rà soát, `contract.agreed` khi hai bên xác nhận |
| `contracts/legal.ts` | Hồ sơ pháp lý theo loại hợp đồng (P1): trần phạt, căn cứ luật (`LEGAL_PROFILES`, `legalProfileOf`); BR-A05 kiểm trần theo hồ sơ (`penaltyCapProblems`) |
| `contracts/package.ts` | Phần của contract trong gói hợp đồng v1 (`toPackageTerms`): điều khoản, ID và tên thật hai bên, ruleSet đã ghim, mốc (tiền theo đồng, phạt của hợp đồng chép xuống từng mốc, vai duyệt theo `approvalPolicy`) cùng 8 điều khoản chấm do `withEvaluationTerms()` của chassis điền (`autoReleaseAllowed`, `ruleScope`, `requiredCondition`, `conditionLogic`, `invoiceRequired`, `approvalRequired`, `approvalQuorum`, `holdOnOpenDispute`; execution chỉ chấm mốc khi gói đã ký mang đủ), thành viên tách theo nhiệm vụ; mở từ AGREED (`PACKAGE_STATES`) |
| `contracts/errors.ts` | Mã lỗi nghiệp vụ của service (`CODES`) và lỗi 422 kèm mọi trường (`unprocessable`, dùng thẳng mã `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT` từ chassis) |
| `contracts/dto.ts` | Thân request `/contracts` (class-validator): tạo, sửa, lọc danh sách, sửa mốc, thành viên, chuyển trạng thái, bình luận |
| `contracts/contracts.service.ts` | Tạo từ mẫu, danh sách qua bộ máy danh sách chung (`list`, `CONTRACT_LIST`, `yourTurn`), xem (BR-A01 `canSee`), sửa có phiên bản, sửa mốc (`updateMilestones`), thành viên (`updateMembers`), chuyển trạng thái (`transition`), bình luận (`comments`, `comment`), gói điều khoản cho signing (`packageTerms`); kiểm điều khoản bằng `draftProblems` của chassis và luật người ký |
| `contracts/contracts.controller.ts` | `POST /contracts`, `GET /contracts`, `GET /contracts/{id}`, `PATCH /contracts/{id}`, `PUT /contracts/{id}/milestones`, `PUT /contracts/{id}/members`, `POST /contracts/{id}/transitions`, `GET /contracts/{id}/package`, `GET`, `POST /contracts/{id}/comments` |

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
  Note over S: kiểm điều khoản; ghim ruleSet theo loại/mẫu, tên mua từ JWT; chép templateSnapshot; cắt mốc
  S->>D: ghi contract-drafts (DRAFT, version 1) + nhật ký CREATE
  S-->>W: 201 hợp đồng
  W->>S: PATCH /contracts/{id} (version đã đọc)
  S->>D: ghi version + 1, xoá xác nhận, cắt lại mốc nếu đổi loại/thời hạn/giá trị
  S-->>W: 200 / 409 VERSION_CONFLICT / 422
  W->>S: POST /contracts/{id}/transitions SUBMIT_REVIEW (bên mua)
  Note over S: kiểm lại mốc, nhiệm vụ, người ký (reviewProblems)
  S->>D: một giao dịch: state IN_REVIEW + outbox contract.review_requested + nhật ký
  W->>S: CONFIRM (mỗi bên, cùng version)
  S->>D: lưu tên tổ chức còn thiếu từ JWT của bên xác nhận; đủ hai bên: AGREED + outbox contract.agreed
  participant B as bus
  D-->>B: OutboxRelay đẩy outbox lên bus (khi có BUS_URL) → audit
  Note over S: signing (TV3) gọi LOCK, UNLOCK, ACTIVATE bằng token người ký
```

## Dữ liệu sở hữu

Chỉ service này ghi các bảng (collection) dưới đây; service khác hỏi qua API hoặc sự kiện.

| Collection | Ý nghĩa | Khai báo trong `packages/contracts/resources.json`? |
| --- | --- | --- |
| contract-templates | Mẫu: thứ tự ký, điều khoản phạt, valueVnd và ruleSetId/ruleSetVersion (4 mẫu nạp sẵn, quản trị thêm, sửa qua `POST`, `PATCH /templates`; `origin` SEED hay APP) | chưa |
| contract-drafts | Hợp đồng từ lúc soạn: điều khoản (giá trị `valueVnd`, tiền từng mốc `plannedVnd`, đồng đầy đủ), `state`, `version`, `templateSnapshot`, ruleSetId/ruleSetVersion, buyerName/supplierName, mảng `milestones`, `signers`, `members`, `confirmations` | có (phần nền khai báo sẵn; bản ghi mang `origin: APP` nên CRUD chung không sửa, xoá được) |
| milestone-templates | Quy trình mốc theo loại hợp đồng, mỗi bản ghi một quy trình kèm ruleSetId/ruleSetVersion và `stages` (4 quy trình nạp sẵn của `OPS`; bản sao riêng của công ty theo N2) | có (phần nền khai báo sẵn) |
| comments | Bình luận rà soát, mỗi bình luận một bản ghi (`contractId`, `userId`, `party`, `text`), chỉ thêm | không, cố ý: khai báo thì CRUD chung `/resources/comments` cho đọc bình luận mọi hợp đồng, bỏ qua BR-A01 |
| confirmations | Xác nhận điều khoản của từng bên | chưa |

Bản dự kiến theo `docs/PHAN_TICH_THIET_KE.md` §3; chủ service sửa khi chốt.

## Endpoint

Chi tiết ở `service/openapi.yaml`. Mỗi endpoint có ít nhất một lỗi nghiệp vụ 4xx kèm mã.

| Phương thức, đường dẫn | Quyền | Lỗi nghiệp vụ |
| --- | --- | --- |
| `GET /templates` | đã đăng nhập; `includeInactive=true` cần `contract-templates:update` | 401 `AUTHENTICATION_REQUIRED`; 403 `PERMISSION_DENIED` |
| `POST /templates` | `contract-templates:create` (quản trị hệ thống) | 400 trường sai; 409 `TEMPLATE_CODE_TAKEN`; 422 `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT` (BR-A05), `INVALID_OPTION` (bộ luật khác loại) |
| `PATCH /templates/{id}` | `contract-templates:update` (quản trị hệ thống) | 404 `RECORD_NOT_FOUND`; 409 `VERSION_CONFLICT`; 422 như `POST` |
| `POST /contracts` | `contracts:draft-write` (bên mua) | 403 `PERMISSION_DENIED`; 409 `CONTRACT_TEMPLATE_UNAVAILABLE`, `VERSION_CONFLICT`, `WORKFLOW_UNAVAILABLE`; 422 `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT` (BR-A05), `PENALTY_INCONSISTENT`, `INVALID_DATES`, `INVALID_SIGNER`, `SIGNERS_BOTH_SIDES`, `SIGNER_COUNT`, `INVALID_SUPPLIER` |
| `GET /contracts` | `contracts:read`, thành viên hợp đồng; truy vấn danh sách chung (`runList`): tìm, `filters` JSON, sắp xếp, trang, `facets` đếm theo trạng thái, bên, loại, chính sách, `yourTurn` | 400 `INVALID_FILTER`, `INVALID_SORT`, `INVALID_PAGINATION` |
| `GET /contracts/{id}` | thành viên hợp đồng | 404 `RECORD_NOT_FOUND` (BR-A01) |
| `PATCH /contracts/{id}` | `contracts:draft-write` (cả `document`, `appendices`: tham chiếu tệp đã tải lên signing; `templateId` đổi mẫu của nháp, chép lại mẫu, thứ tự ký khác thì xoá người ký) | 409 `CONTRACT_LOCKED`, `VERSION_CONFLICT`, `CONTRACT_TEMPLATE_UNAVAILABLE`; 422 như `POST`; 400 tệp không phải PDF/DOCX, quá 20 MB, quá 20 phụ lục |
| `PUT /contracts/{id}/milestones` | `contracts:digitize` (bên mua) | 400 chứng từ không thuộc danh sách; 422 `PAYMENT_SPLIT_INVALID` (BR-A03), `MILESTONE_DATES_INVALID` (BR-A04), `MILESTONE_EDIT_INVALID`; 409 `CONTRACT_LOCKED`, `VERSION_CONFLICT` |
| `PUT /contracts/{id}/members` | `contracts:draft-write` (bên mua) | 403 `PERMISSION_DENIED`; 422 `EXECUTOR_MISSING`, `EXECUTOR_WRONG_SIDE`, `EVENT_WRONG_SIDE` (BR-A06), `SOD_CONFLICT` (BR-A07), `INVALID_MEMBER`, `ROLE_WRONG_SIDE` (vai trò của bên kia); 409 `CONTRACT_LOCKED`, `VERSION_CONFLICT` |
| `POST /contracts/{id}/transitions` | `contracts:read`, rồi theo hành động: `SUBMIT_REVIEW`, `CANCEL` bên mua có `contracts:draft-write`; `REQUEST_CHANGES` bên bán; `CONFIRM` thành viên mỗi bên; `LOCK`, `UNLOCK`, `ACTIVATE` do signing gọi bằng token của thành viên có `signing:sign` hoặc `signing:cancel` | 409 `INVALID_TRANSITION` (BR-A02), `CONFIRMATION_RESET` (BR-A08), `VERSION_CONFLICT`; 403 `PERMISSION_DENIED`; 422 như `PUT` mốc, thành viên khi gửi rà soát, `SIGNER_COUNT`, `INVALID_SIGNER`, `SIGNER_ORDER_MISMATCH` (người ký lệch thứ tự vai trò ký của mẫu), `APPROVAL_ROLE_MISSING` (chính sách phê duyệt cần vai trò mà không thành viên bên mua nào giữ), `REASON_REQUIRED` |
| `GET /contracts/{id}/package` | `contracts:read`, thành viên (signing gọi bằng token của thành viên) | 404 `RECORD_NOT_FOUND` (BR-A01); 409 `CONTRACT_NOT_AGREED` (chưa AGREED), `RULE_SET_UNAVAILABLE`, `PARTY_NAME_UNAVAILABLE` |
| `GET /contracts/{id}/comments` | `contracts:read`, thành viên | 404 `RECORD_NOT_FOUND` (BR-A01) |
| `POST /contracts/{id}/comments` | `contracts:read`, thành viên | 400 nội dung rỗng; 404 (BR-A01); 409 `CONTRACT_LOCKED` (từ AGREED, đã huỷ) |

Chi tiết (schema, hành động chuyển trạng thái) ở `openapi.yaml`. Mã lỗi theo `docs/PHAN_TICH_THIET_KE.md`
§4: `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT` (BR-A05), `PAYMENT_SPLIT_INVALID` (BR-A03),
`MILESTONE_DATES_INVALID` (BR-A04). Đã làm: `GET /templates`, `POST /contracts`, `GET /contracts`,
`GET /contracts/{id}`, `PATCH /contracts/{id}`, `PUT /contracts/{id}/milestones`, `PUT /contracts/{id}/members`, `POST /contracts/{id}/transitions`
(đủ 7 hành động), `GET /contracts/{id}/package` (gói điều khoản cho signing), `GET`, `POST /contracts/{id}/comments`.

## Sự kiện

| Phát | Nhận |
| --- | --- |
| `contract.review_requested` `{ contractId, partyId }` (gửi rà soát, `partyId` là bên bán được mời rà soát) → audit | không nhận sự kiện nào; signing đọc `GET /contracts/{id}` |
| `contract.agreed` `{ contractId }` (hai bên xác nhận, IN_REVIEW → AGREED) → audit (`events.json`; signing nghe được nếu cần) | |

## Rà soát nghiệp vụ

Chỗ quy tắc nghiệp vụ cần diễn giải thêm, và service xử lý thế nào.

- Quy trình mốc: các giai đoạn được tính một lần từ `milestones.csv` của Data Pack và ghi thẳng
  vào `seed.ts` (tỷ lệ phổ biến nhất, số ngày trung vị), không đọc CSV lúc khởi động. Cả 4 quy trình tổng 100,00% (NGHIEP_VU.md: tổng `payment_percent` = 100%).
- Ân hạn, phạt, trần ở Data Pack có ở cả hợp đồng và từng mốc; với 220 mốc có phạt, giá trị ở mốc
  luôn bằng giá trị ở hợp đồng, nên mẫu giữ một bộ điều khoản phạt cho cả hợp đồng.
- Hạn mốc bảo hành: mốc nào cũng có hạn đề xuất theo lịch chuẩn, người soạn sửa ở `PUT /contracts/{id}/milestones` (việc 6).
- Sửa mốc giữ đúng số mốc và loại mốc của quy trình (mỗi `sequence` một lần, không thêm, không bớt),
  để mốc luôn khớp quy trình. Đổi loại, thời hạn hay giá trị ở `PATCH` thì cắt lại mốc từ
  quy trình, bỏ phần đã sửa tay vì lịch mốc tính lại theo thời hạn mới, và
  bỏ nhiệm vụ của thành viên trên mốc không còn trong quy trình mới.
- P1, BR-A05: trần phạt lấy từ hồ sơ pháp lý của loại hợp đồng (`legal.ts`), không dùng số 8% cố
  định của chassis; cả 4 loại đều là thương mại (`COMMERCIAL`, Điều 301) nên kết quả như cũ. Hồ sơ
  lưu ở `legalProfile` của hợp đồng (gói hợp đồng v1 có trường này), đổi loại thì cập nhật lại.
  Hồ sơ dân sự (cảnh báo, không chặn) hay xây dựng vốn nhà nước (12%) chưa làm, vì chưa có loại
  hợp đồng nào dùng.
- P2, lãi chậm trả (Điều 306): hợp đồng chỉ giữ điều khoản (`paymentTermDays`, `latePaymentRatePct`
  mỗi năm), payment (TV5) tính lãi. Bản nháp mới đề xuất 30 ngày, 10,00%/năm; gửi `null` cả
  hai thì hợp đồng không có điều khoản này. Lãi suất được chuẩn
  hoá hai chữ số thập phân (`"7.5"` → `"7.50"`).
- BR-A05 không kiểm ở `PUT /milestones`: mốc chỉ bật, tắt phạt (`latePenalty`); mức phạt, trần là
  của hợp đồng, kiểm ở `POST`, `PATCH`.
- Hạn mốc bắt buộc có: mốc luôn có hạn đề xuất nên không cần trạng thái "chưa có hạn".
- Thành viên gán nhiệm vụ theo từng người (`userId`), chưa theo chức vụ; đã báo nhóm trưởng. Gói
  hợp đồng v1 cũng ghi thành viên theo người.
- BR-A06 "mỗi loại chứng từ thuộc đúng một bên": bên của từng loại lấy từ policy của decision
  (`case4_btc.json`); thêm mã `EVENT_WRONG_SIDE` (thiết kế chỉ có `EXECUTOR_MISSING`)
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
  là thành viên đúng bên.
- Sự kiện ghi vào `outbox` trong cùng giao dịch với bước chuyển: bước bị từ chối thì không có sự
  kiện, ghi xong mà relay chưa đẩy thì lần sau đẩy tiếp. `UNLOCK` (SIGNING → AGREED) không phát lại
  `contract.agreed` vì đó là bù trừ của signing; `contract.activated` do signing phát.
- BR-A01: bên bán thấy hợp đồng từ lần gửi rà soát đầu (`sentForReview`), không dựa vào `state`:
  bản nháp bị huỷ trước khi gửi có `state` CANCELLED nhưng bên bán chưa từng được xem.
- BR-A01: chỉ thành viên hợp đồng xem được bản nháp, không phải cả công ty bên mua
  (`contracts:read` phạm vi `org` là chưa đủ), như `PHAN_TICH_THIET_KE.md` §4.
- Cần nhóm trưởng xem: `packages/contracts` (phần nền) cho CONTRACT_OWNER, LEGAL_REVIEWER đọc và
  tạo `contract-drafts` qua CRUD chung `/resources/contract-drafts`. Đường đó bỏ qua BR-A01 khi đọc
  và bỏ qua mọi kiểm tra khi tạo; sửa, xoá đã bị chặn nhờ `origin: APP`. Đề xuất bỏ các quyền
  `contract-drafts:*` của CRUD chung ở repo cha.
- Mã hợp đồng (D5) dạng `<mã tổ chức>-<năm>-<số>`, ví dụ `B010-2026-0001`: token chỉ có mã tổ chức,
  chưa có mã viết tắt của công ty như `NOVA`.

## Điểm thiết kế

Những gì service làm thêm cho chắc, và vì sao (dùng cho báo cáo).

- Service không cần Data Pack để chạy: quy trình mốc là dữ liệu nạp sẵn, không đọc CSV lúc khởi
  động.
- `GET /templates` chỉ trả quy trình của `OPS` và của chính công ty người gọi, sẵn cho mẫu riêng
  của doanh nghiệp (N2) mà không lộ mẫu của công ty khác.
- Tiền lưu theo đồng đầy đủ (`"1000000000"`), tính bằng hàm chung (`BigInt`), không số thực, không
  theo triệu; bản ghi cũ lưu theo triệu được đổi một lần lúc khởi động (`millionToVnd`).
- Tổng tiền các mốc luôn đúng bằng giá trị hợp đồng: mỗi mốc làm tròn xuống đến đồng, mốc cuối
  nhận phần dư.
- Sửa hợp đồng kiểm `version` hai lần (trước và trong giao dịch), hai người sửa cùng lúc thì người
  sau nhận 409 thay vì ghi đè; mỗi lần sửa xoá các xác nhận đã có (BR-A08).
- Lỗi điều khoản trả 422 kèm mọi trường sai một lần (`errors[]`), form đánh dấu được hết.


## Gói điều khoản: bộ luật, tên bên và metadata hiển thị

`GET /contracts/{id}/package` giữ nguyên response envelope và năm trường cấp gói:
`contract`, `parties`, `milestones`, `members`, `ruleSet`. Đây là phần contract sở hữu của
`SCW_CONTRACT_PACKAGE_V1`; signing thêm `schema`, `document`, `signatures`. DTO/type dùng
`Pick<ContractPackageV1, ...>`; mapper liệt kê rõ từng trường, không trải toàn bộ bản ghi vào gói.
`paymentTermDays`, `latePaymentRatePct`, `milestone.name` không nằm trong phần này. Không đổi bất kỳ
quy tắc hoặc kiểu tiền nào: `valueVnd`, `plannedVnd` vẫn là chuỗi số đồng nguyên.

### Chọn và đóng băng bộ luật

| Loại | ruleSetId của mẫu/quy trình | ruleSetVersion khởi tạo |
| --- | --- | --- |
| GOODS_SUPPLY | R_GOODS_STD | 1.0.0 |
| SERVICES | R_SERVICE_STD | 1.0.0 |
| SOFTWARE_IMPLEMENTATION | R_SOFTWARE_STD | 1.0.0 |
| MAINTENANCE | R_MAINTENANCE_STD | 1.0.0 |

ID đối chiếu `contracts.csv` cột `rule_set_id` và `payment_rules.csv` của Data Pack. Data Pack
không có cột version của bộ luật; `1.0.0` là release khởi tạo được khai báo ở seed, tách biệt
version số nguyên của template. Decision cần có release cùng ID/version khi triển khai.

Bốn mẫu hợp đồng hiện có là thứ tự ký, mặc định GOODS_SUPPLY, dùng được cho nhiều loại. Nếu loại
hợp đồng khớp loại của mẫu đã chọn thì ưu tiên release của mẫu đó; nếu khác thì lấy release từ
quy trình của loại thực tế. Vì vậy BUYER_FIRST + SERVICES dùng R_SERVICE_STD, không dùng R_GOODS_STD.
`POST` và `PATCH` lúc soạn cho nhận `ruleSetId` tùy chọn; chỉ chọn release đã cấu hình ở mẫu/quy
trình của loại đó và trong phạm vi tổ chức/OPS. DTO chặn null, kiểu khác string, ID rỗng/sai dạng;
ID không có hoặc khác loại trả 422 với `errors[{field: ruleSetId, code: INVALID_OPTION}]` theo chassis.
Version do server lấy từ template, không nhận ruleSetVersion hoặc buyerName trong body.

Hợp đồng mới ghi ruleSetId/ruleSetVersion riêng, đồng thời giữ trong templateSnapshot cùng
contractType thực tế. Sửa tiêu đề không đổi release đã ghim; đổi loại hợp đồng chọn release của
loại mới, xoá xác nhận và tăng version như các điều khoản khác. Từ AGREED trở đi không sửa được.

Hợp đồng cũ: ưu tiên release đã lưu trên bản ghi; nếu chưa có thì dùng templateSnapshot cùng loại;
nếu snapshot chưa có thông tin thì suy từ mẫu đã chọn (kể cả mẫu đã ngừng active), sau đó quy trình
chuẩn của loại. GET không sửa lịch sử. Trường hợp trước đây chưa lưu version không thể phục dựng
một release lịch sử đã mất: lần suy ra dùng cấu hình template đang có; trường hợp đó cần rà soát
trước khi ký. Template thiếu cả hai trường được bổ sung metadata lúc seed; release đã khai báo,
tên mẫu, version và nội dung quản trị đã chỉnh đều được giữ. Không tạo release `default` khi lỗi;
không phân giải được trả 409 RULE_SET_UNAVAILABLE.

### Quyết định về tên tổ chức (mục 3)

Contract chưa có danh bạ tổ chức riêng. Identity có CRUD `/resources/organizations`, nhưng quyền
đọc không được bảo đảm cho người soạn CONTRACT_OWNER; chưa có hợp đồng tra cứu tổ chức liên service
cho luồng này. Không đọc database identity, không thêm lời gọi endpoint giả định.

Phương án nhỏ nhất trong repo này:

- `buyerName` chụp từ claim `roleChipOrganization` đã được JWT xác thực lúc tạo; claim trống hoặc
  bằng organizationId được xem là chưa biết tên, không dùng mã thay tên.
- `supplierName` tùy chọn khi soạn (string không rỗng, tối đa 250 ký tự), là tên được ghi trong điều
  khoản để hai bên xác nhận; đây không phải một lần xác minh pháp nhân qua identity.
- Nếu tên còn thiếu, CONFIRM của mỗi bên chụp tên tổ chức của chính bên đó từ JWT. Tên đã được lưu
  trong điều khoản không tự đổi theo lần đăng nhập sau. Đổi supplierId khi soạn phải gửi tên mới
  hoặc tên cũ bị xoá; xác nhận cũ cũng bị xoá theo luồng hiện có.
- Với dữ liệu cũ, GET package có thể dùng tên của chính bên đang gọi nếu chưa lưu; không ghi ngầm
  vào DB. Nếu vẫn thiếu tên bên kia, trả 409 PARTY_NAME_UNAVAILABLE. Không có nguồn đáng tin để
  tự suy ra tên tổ chức khác. Dữ liệu AGREED cũ cần backfill được duyệt hoặc một endpoint lookup
  identity được chốt riêng; repo này không tự sửa hợp đồng đã thoả thuận.

### Web, signing và ghi chú cho PR tích hợp

GET `/contracts/{id}` giữ mọi trường chi tiết cũ và thêm `packageMetadata` gồm paymentTermDays,
latePaymentRatePct và danh sách `{ sequence, name }`. UI đọc tên mốc/điều khoản thanh toán ở đây;
không đưa packageMetadata vào gói phát sang execution. Web có thể gửi supplierName từ lựa chọn
nhà cung cấp và ruleSetId khi có bộ chọn; bỏ trống vẫn dùng template theo loại. Không gửi các
trường chỉ đọc buyerName/ruleSetVersion trong POST/PATCH.

Đã đọc adapter signing: `normalizeSnapshot` dùng `pkg.ruleSet ?? default` và
`buildContractPackage` dùng `snap.ruleSet ?? default`; tên có sẵn cũng được ưu tiên hơn ID.
Vì vậy dữ liệu mới không bị khoản bù ghi đè trong mã hiện đang đọc. Các fallback còn tồn tại,
phiên ký cũ đã lưu snapshot default không được sửa tự động. Sau khi PR này vào main, giao riêng
việc dọn fallback/hợp đồng response ở signing và cập nhật kiểu web; không sửa các repo đó ở đây.
Chưa khẳng định lại E2E 10/10: phiên này chỉ kiểm local, không push/PR/E2E theo yêu cầu mới nhất.

### Kiểm thử

`package.test.mjs` dùng Ajv 2020 + formats đối chiếu trực tiếp schema JSON có sẵn sau khi gắn
metadata ký giả lập của test. Vì schema chung hiện cho phép extension properties, test còn đóng
additionalProperties trên bản sao trong bộ nhớ để kiểm tương đương forbidNonWhitelisted của
execution, và chứng minh các trường paymentTermDays/latePaymentRatePct/milestone.name bị từ chối.
Không sửa schema chung. `rule-sets.test.mjs` phủ legacy, release template riêng, phiên bản được
đóng băng, đổi loại, backfill idempotent, thiếu tên và cấu hình không hợp lệ. Các ca HTTP kiểm
DTO/chọn rule/sửa nháp, JWT tên bên, giới hạn trạng thái và metadata riêng.
