# Changelog — contract

Thay đổi của service này; mới nhất ở trên. `CHANGELOG.md` ở gốc repo là của phần nền (kéo từ repo
cha), không ghi vào đó để khỏi xung đột khi đồng bộ.

## Chưa phát hành

- **feat(contract): carry the evaluation terms in the package** — `toPackageTerms()` trả kết quả qua `withEvaluationTerms()` của chassis nên gói chốt gửi signing mang `contract.autoReleaseAllowed` và, ở từng mốc, `ruleScope`, `requiredCondition`, `conditionLogic`, `invoiceRequired`, `approvalRequired`, `approvalQuorum`, `holdOnOpenDispute` theo luật CodeCash (`factory.ts`, `drafts.ts`); thiếu các trường này execution trả 409 `SIGNED_FACTS_UNAVAILABLE` cho mọi mốc của hợp đồng tạo trong app (từ execution#12); cần execution#14 đã merge; test trong `service/test/package.test.mjs`
- **feat(contract): let a draft switch its template** — `PATCH /contracts/{id}` nhận `templateId` (và `templateVersion` đã đọc) như CodeCash cho đổi mẫu khi còn là nháp: mẫu phải đang dùng (409 `CONTRACT_TEMPLATE_UNAVAILABLE`, sai phiên bản 409 `VERSION_CONFLICT`), hợp đồng chụp lại `templateSnapshot` (tên, thứ tự ký, bộ luật theo mẫu mới và loại, văn bản mẫu nếu người soạn chưa tự viết), thứ tự ký khác thì xoá người ký để chọn lại, thành viên và mốc giữ nguyên (đổi loại vẫn cắt lại mốc như cũ), xác nhận bị huỷ như mọi lần sửa (BR-A08); test trong `service/test/contracts.test.mjs`
- **feat(contract): keep the contract file and appendices stored by signing** — `PATCH /contracts/{id}` nhận `document` (tệp hợp đồng: `id` ở signing, tên, `PDF`/`DOCX`, cỡ ≤ 20 MB; `null` để bỏ) và `appendices` (tối đa 20, như CodeCash); hợp đồng trả `document`, `appendices` và `documentId` (id tệp mà signing đọc ở `GET /signing-sessions/contracts/{id}/setup` để ký đúng tệp đã tải); contract chỉ giữ tham chiếu, signing giữ và kiểm tệp (BR-A11); sửa trên bản nháp như mọi điều khoản (BR-A08)
- **feat(contract): need an executor of the party that completes each milestone** — siết BR-A06: mỗi bên có chứng từ trong mốc phải có người thực hiện mốc đó (mốc giao hàng có người bên bán, mốc nghiệm thu có người bên mua, mốc UAT kèm hoá đơn có cả hai), nếu không `PUT /members` và gửi rà soát trả 422 `EXECUTOR_WRONG_SIDE` tại `milestones.<i>`; như `AUTHORITY` của CodeCash và execution chỉ nhận chứng từ đúng bên, thiếu người đúng bên thì mốc kẹt; người bên kia cùng thực hiện vẫn được (đội của `scripts/e2e.mjs`, `seed-demo.mjs` không đổi); mốc không có chứng từ thì bên nào cũng được
- **feat(contract): require a buyer member for each approval role of the policy** — gửi rà soát trả 422 `APPROVAL_ROLE_MISSING` tại `members` khi chính sách phê duyệt cần vai trò duyệt mốc (`CONTRACT_OWNER`; thêm `SECONDARY_APPROVER` với `DUAL_APPROVAL`, `FINANCE_APPROVER` với `FINANCE_PLUS_OWNER`) mà không thành viên bên mua nào giữ; execution chờ đúng các vai trò này duyệt từng mốc (`approvalRoles` của gói), thiếu người thì mốc kẹt; không cần khi `AUTO_IF_ALL_CONDITIONS` hoặc mọi mốc miễn duyệt; `APPROVAL_ROLES` của `package.ts` dùng chung
- **feat(contract): check that a member's role belongs to their party** — `PUT /contracts/{id}/members` (và gửi rà soát) trả 422 `ROLE_WRONG_SIDE` tại `members.<i>.role` khi vai trò ký, duyệt của một bên gán cho người bên kia (`SUPPLIER` cho bên mua; `CONTRACT_OWNER`, `LEGAL_REVIEWER`, `FINANCE_APPROVER`, `SECONDARY_APPROVER` cho bên bán); vai trò khác (riêng của tổ chức) vẫn qua; `ROLE_PARTY` trong `members.ts`
- Thứ tự vai trò ký của mẫu được áp dụng: hợp đồng chụp `signerRoles` vào `templateSnapshot`; khi gửi rà soát, người ký phải đủ số lượt, đúng bên của từng lượt và đúng vai trò khi biết vai trò của thành viên, sai thì 422 `SIGNER_ORDER_MISMATCH`; hợp đồng tạo trước khi chụp không bị kiểm; test trong `service/test/contracts.test.mjs`.
- Quản trị mẫu hợp đồng (CodeCash `admin-contract-templates`): `POST /templates`, `PATCH /templates/{id}` cho quản trị hệ thống (`contract-templates:create`, `:update`), `GET /templates?includeInactive=true`; tiền theo đồng, phần trăm hai chữ số thập phân, trần phạt theo hồ sơ pháp lý (BR-A05), bộ luật chỉ trong cùng loại và ghim phiên bản, sửa theo phiên bản (409), ngừng mẫu bằng `active: false`; mã lỗi `TEMPLATE_CODE_TAKEN`; test `service/test/templates-admin.test.mjs`.
- `GET /contracts` dùng bộ máy danh sách chung của chassis (`runList`, như danh sách CodeCash): `filters` JSON theo bên mua, bên bán, loại, chính sách, trạng thái, `yourTurn`; sắp xếp theo mã, bên, giá trị, ngày; `facets` đếm cho ô thống kê, tab và bộ lọc; mỗi dòng thêm `buyerName`, `supplierName`, `approvalPolicy`, `yourTurn`; `status`, `pageSize` giữ cho người gọi cũ; test trong `service/test/contracts.test.mjs`.

- `GET /contracts/{id}/package` trả tên tổ chức và ruleSet có ID/version thật theo template/loại;
  ghim release trên hợp đồng mới, suy ra từ snapshot/template cho hợp đồng cũ. Bổ sung metadata
  còn thiếu cho seed cũ, giữ release đã được cấu hình và từ chối lựa chọn khác loại.
- DTO nhận ruleSetId/supplierName khi soạn; snapshot buyerName từ JWT khi tạo và tên tổ chức còn
  thiếu từ JWT của chính bên xác nhận; đổi supplierId xoá tên cũ. Thiếu dữ liệu lịch sử trả
  PARTY_NAME_UNAVAILABLE hoặc RULE_SET_UNAVAILABLE, không dùng tên mã hay release default.
- Phần package chỉ chứa trường của SCW_CONTRACT_PACKAGE_V1. GET chi tiết giữ nguyên dữ liệu hiển
  thị/thanh toán và thêm packageMetadata; test Ajv 2020 đọc schema chung, kiểm whitelist chặt,
  legacy, release bất biến và cập nhật qua HTTP. Không thay đổi cách biểu diễn/tính tiền.

- Gói hợp đồng v1, phần của contract (TV2_GOI_HOP_DONG.md, chốt 28/11): `toPackageTerms` trong
  `contracts/package.ts` và `GET /contracts/{id}/package` (từ AGREED, thành viên; 409
  `CONTRACT_NOT_AGREED` trước đó) để signing (TV3) dựng gói; test `service/test/package.test.mjs`
  và ca HTTP trong `service/test/contracts.test.mjs`.

- Tiền theo đồng đầy đủ (D3, `money-vnd.v1`): `valueVnd` thay `valueMillion` ở hợp đồng và mẫu,
  `plannedVnd` ở từng mốc; chia tiền mốc bằng hàm chung `money.ts`; bản ghi cũ theo triệu đổi một
  lần lúc khởi động; test `service/test/money.test.mjs`, `service/test/templates.test.mjs`.

- Đồng bộ mã lỗi trần phạt `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT` trong `contracts.service.ts` và bỏ ánh xạ tạm `PENALTY_OVER_LEGAL_CAP` trong `errors.ts`.

- Lãi chậm trả (P2, Điều 306): bản nháp mới đề xuất 30 ngày, 10,00%/năm; `null` cả hai thì không
  có; lãi suất chuẩn hoá hai chữ số; test `service/test/contracts.test.mjs`.

- Hồ sơ pháp lý theo loại hợp đồng (P1): `legalProfile` trên hợp đồng, trần phạt BR-A05 theo hồ sơ
  (thương mại 8%, Điều 301); test `service/test/legal.test.mjs`, `service/test/contracts.test.mjs`.

- Phát `contract.review_requested` (gửi rà soát) và `contract.agreed` (hai bên xác nhận) qua outbox,
  cùng giao dịch với bước chuyển; test `service/test/events.test.mjs`, `service/test/contracts.test.mjs`.

- `GET`, `POST /contracts/{id}/comments`: bình luận rà soát của thành viên, chỉ thêm, đóng từ AGREED;
  test `service/test/contracts.test.mjs`.

- `POST /contracts/{id}/transitions`: máy trạng thái (BR-A02); gửi rà soát kiểm lại mốc, nhiệm vụ,
  người ký; bên bán yêu cầu sửa (bắt buộc lý do); hai bên
  xác nhận cùng phiên bản thì AGREED (BR-A08); signing khoá, mở khoá, kích hoạt; huỷ kèm lý do; test `service/test/review.test.mjs`, `service/test/contracts.test.mjs`.

- `PUT /contracts/{id}/members`: thành viên và nhiệm vụ trên từng mốc; mốc nào cũng có người thực
  hiện, chứng từ đúng bên (BR-A06), không vừa thực hiện vừa duyệt (BR-A07); test
  `service/test/members.test.mjs`, `service/test/contracts.test.mjs`.

- `PUT /contracts/{id}/milestones`: sửa tỷ lệ, hạn, chứng từ, phạt, duyệt của từng mốc; tổng
  100,00% (BR-A03), hạn trong thời hạn và không giảm (BR-A04), tiền tính lại luôn bằng giá trị hợp
  đồng; test `service/test/milestones.test.mjs`, `service/test/contracts.test.mjs`.

- `POST /contracts`, `GET /contracts`, `GET /contracts/{id}`, `PATCH /contracts/{id}`: soạn hợp
  đồng từ mẫu, mốc cắt từ quy trình của loại, chỉ thành viên xem (BR-A01), trần phạt 8% (BR-A05),
  sửa theo phiên bản; test HTTP `service/test/contracts.test.mjs`.
- `GET /templates`: 4 mẫu hợp đồng (thứ tự ký) và 4 quy trình mốc theo loại hợp đồng, nạp sẵn một
  lần lúc khởi động; test HTTP `service/test/templates.test.mjs`.
