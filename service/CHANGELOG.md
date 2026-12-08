# Changelog — contract

Thay đổi của service này; mới nhất ở trên. `CHANGELOG.md` ở gốc repo là của phần nền (kéo từ repo
cha), không ghi vào đó để khỏi xung đột khi đồng bộ.

## Chưa phát hành

- **feat(contract): the system administrator sets the approval tiers by contract value** — collection `approval-tiers`, `GET /templates/approval-tiers` (mọi người đã đăng nhập), `PUT /templates/approval-tiers` (`contract-templates:update`, cả danh sách, theo `version`), `GET /templates/approval-tiers/history`. Mỗi mức: trên giá trị nào thì được chọn chính sách duyệt nào; luật `APPROVAL_POLICY_TOO_WEAK` đọc các mức này thay cho con số 1 tỷ viết trong mã. Mặc định giữ đúng luật cũ. 422 `TIER_ZERO_MISSING`, `TIER_DUPLICATE`, `TIER_LOOSER_THAN_BELOW`. Test trong `service/test/catalog.test.mjs`

- **feat(contract): a contract above 1 billion VND needs two approvers** — tạo, sửa bản nháp, `SUBMIT_REVIEW`, `SEND_TO_SIGN`: giá trị trên 1.000.000.000 đồng mà chính sách duyệt là `AUTO_IF_ALL_CONDITIONS` hoặc `SINGLE_BUYER_APPROVAL` thì 422 `APPROVAL_POLICY_TOO_WEAK` ở `approvalPolicy`; đúng 1 tỷ vẫn nhận (mẫu Data Pack mặc định). Test trong `service/test/contracts.test.mjs`; giá trị mẫu trong vài test hạ dưới 1 tỷ

- **fix(contract): an edit can no longer empty a catalogue field with null** — `PATCH` loại hợp đồng, loại mốc, loại chứng từ, mẫu mốc: trường gửi lên phải có giá trị (`null` là 400 theo trường; bỏ trường thì giữ nguyên). Trước đây `null` lọt qua và xoá trống tên, chứng từ của loại mốc (hai loại mốc `R_GOODS_STD:COMMISSIONING`, `INSTALLATION` trên máy demo), làm màn danh mục mốc lỗi. `GET /templates/milestone-types`, `/templates/rule-sets` hiện dòng hỏng đó bằng mã và danh sách chứng từ rỗng. Test trong `service/test/catalog.test.mjs`

- **feat(contract): delete a template or catalogue row made by mistake** — `DELETE /templates/{id}` (`contract-templates:delete`), `DELETE /templates/{workflows,milestone-types,evidence-types}/{id}` (`milestone-templates:delete`): chỉ xoá dòng quản trị tạo (`origin: APP`) mà chưa gì dùng (bản nháp, mẫu hợp đồng, bản sao của tổ chức, giai đoạn, loại mốc, mốc của bản nháp; mẫu lịch mặc định của loại thì 409 `WORKFLOW_IS_DEFAULT`); dòng Data Pack 409 `SEED_NOT_DELETABLE`, dòng đang dùng 409 `STILL_IN_USE`, khi đó ngừng dùng như trước. Như Jira (chỉ xoá workflow không scheme nào dùng), Salesforce (chỉ xoá giá trị chưa bản ghi nào dùng). Nhật ký chuỗi băm giữ các trường của dòng đã xoá. Test trong `service/test/templates-admin.test.mjs`, `service/test/catalog.test.mjs`

- **feat(contract): keep and show the history of templates and catalogue rows** — mỗi lần quản trị thêm, sửa mẫu hợp đồng, loại hợp đồng, loại mốc, loại chứng từ, mẫu mốc, service ghi mục nhật ký có tên thao tác (`CREATE`, `UPDATE`) nên nhật ký chuỗi băm giữ từng trường đổi, trước và sau (trước đây là `SYSTEM_WRITE` chỉ kèm mã băm). Thêm `GET /templates/{id}/history`, `GET /templates/{contract-types,milestone-types,evidence-types,workflows}/{id}/history` (quyền sửa của dòng đó; 404 `RECORD_NOT_FOUND`): ai sửa, lúc nào, trường nào; lần sửa cũ trả `changes: null`. Test trong `service/test/templates-admin.test.mjs`, `service/test/catalog.test.mjs`

- **feat(contract): refuse catalogue names and descriptions that say nothing** — tạo, sửa loại hợp đồng, loại mốc: tên ít nhất 3 ký tự, mô tả bắt buộc khi tạo, ít nhất 20 ký tự và 3 từ (400 theo trường), vì người soạn chọn theo mô tả và bộ đọc hợp đồng so hợp đồng với mô tả; loại chứng từ: tên ít nhất 3 ký tự. Bốn loại gốc có mô tả (trước đây trống, mô hình chỉ thấy tên); dữ liệu đã có được điền mô tả khi khởi động nếu loại gốc còn trống, mô tả quản trị đã viết giữ nguyên. Test trong `service/test/catalog.test.mjs`

- **feat(contract): let a contract template name its milestone template** — mẫu hợp đồng có `workflowId` (mẫu mốc đang dùng của đúng loại; `POST`, `PATCH /templates` nhận, sai loại hoặc đã ngừng: 422 `workflowId` `INVALID_OPTION`; `null` bỏ chọn; đổi loại mà không gửi thì bỏ chọn). `POST /contracts` không gửi `workflowId` thì cắt mốc từ mẫu mốc của mẫu hợp đồng (còn dùng và đúng loại), nếu không thì mặc định của loại như trước. Người soạn chỉ chọn một mẫu là có cả lịch mốc. Test trong `service/test/templates-admin.test.mjs`
- **feat(contract): describe each seeded milestone type** — 13 loại mốc Data Pack có mô tả "khi nào là mốc này" (`templates/milestone-descriptions.ts`), loại mẫu chưa ai sửa (`version` 1, mô tả trống) được điền bù khi khởi động; gợi ý mốc gửi cho mô hình mô tả và tên chứng từ của từng loại để chọn đúng loại, tên mốc theo điều kiện, lý do bằng ngôn ngữ của hợp đồng
- **feat(contract): send a draft straight to signing, as CodeCash** — hành động `SEND_TO_SIGN` (bên mua, nháp hoặc `CHANGES_REQUESTED` → `AGREED`) kiểm như `SUBMIT_REVIEW` rồi đi thẳng tới trạng thái sẵn sàng ký, nhà cung cấp thấy hợp đồng, ghi `contract.agreed`; `REOPEN` (bên mua, `AGREED` → nháp, ẩn lại với nhà cung cấp) để sửa sau khi huỷ phiên ký. Lệch BR-A08, xem Rà soát trong `SERVICE.md`. Test trong `service/test/contracts.test.mjs`, `transitions.test.mjs`
- **feat(contract): let the drafter write what each milestone's documents must show** — mốc có `evidenceNote` (≤ 500 ký tự, `PUT /contracts/{id}/milestones` nhận, bỏ khoảng trắng hai đầu, chuỗi rỗng là xoá); `POST /contracts/samples` in dòng "Yêu cầu: …" dưới chứng từ ở bảng mốc Điều 4. Gói hợp đồng không đổi. Test trong `service/test/contracts.test.mjs`, `samples.test.mjs`
- **feat(contract): offer a "Mốc khác" the drafter names** — mỗi bộ luật có loại mốc `OTHER` ("Mốc khác") trong danh mục; `PUT /contracts/{id}/milestones` nhận `name` cho mốc loại này (bắt buộc với mốc thêm; loại khác gửi `name` là 422 `INVALID_OPTION`); mốc `OTHER` luôn cần duyệt (422 `APPROVAL_REQUIRED` nếu tắt), gói hợp đồng ghi người duyệt theo chính sách, `CONTRACT_OWNER` khi chính sách tự động; gửi rà soát kiểm có người giữ vai duyệt. Test trong `service/test/contracts.test.mjs`, `milestones.test.mjs`, `catalog.test.mjs`
- **feat(contract): let the drafter add and remove milestones** — `PUT /contracts/{id}/milestones` nhận danh sách mốc mới (1–8, đánh số lại theo thứ tự gửi): mốc có `type` là mốc thêm, thuộc loại mốc đang dùng của bộ luật (422 `MILESTONE_TYPE_NOT_IN_RULE_SET`), lấy tên, chứng từ, áp phạt từ danh mục, `source: ADDED`; mốc không gửi bị xoá, mốc của quy trình bị xoá ghi vào `removedMilestones` (trả trong chi tiết hợp đồng, xoá khi cắt lại mốc); nhiệm vụ thành viên đổi theo số mốc mới. Thiếu mốc không còn là `MILESTONE_EDIT_INVALID` mà là thêm, xoá hợp lệ (tổng tỷ lệ vẫn phải 100,00%). Lệch `NGHIEP_VU.md` (số mốc theo quy trình), xem Rà soát trong `SERVICE.md`. Test trong `service/test/milestones.test.mjs`, `contracts.test.mjs`
- **feat(contract): manage evidence types as data** — collection `evidence-types` (loại chứng từ: tên, bên nộp), nạp 11 loại Data Pack; `GET`, `POST /templates/evidence-types`, `PATCH /templates/evidence-types/{type}` (`milestone-templates:*`); chứng từ còn được loại mốc hoặc mẫu mốc đang dùng yêu cầu thì không ngừng được (422 `EVIDENCE_TYPE_IN_USE`). Giai đoạn mẫu mốc, loại mốc và `PUT /contracts/{id}/milestones` kiểm chứng từ theo danh mục (chứng từ lạ: 422 `INVALID_OPTION` thay cho 400); kiểm bên nộp của thành viên (BR-A06) và bản PDF mẫu đọc tên, bên nộp từ danh mục. Gói hợp đồng không đổi; execution (TV3) và decision (TV5) cần biết mã mới (xem Rà soát trong `SERVICE.md`). Test trong `service/test/catalog.test.mjs`, `contracts.test.mjs`
- **feat(contract): manage milestone types as data** — collection `milestone-types` (loại mốc theo bộ luật: tên, chứng từ, áp phạt, ngày gợi ý), nạp từ các quy trình Data Pack; `GET`, `POST /templates/milestone-types`, `PATCH /templates/milestone-types/{id}` (`milestone-templates:*`); loại mốc đang được mẫu mốc dùng thì không ngừng được (422 `MILESTONE_TYPE_IN_USE`); `GET /templates/rule-sets` và kiểm giai đoạn của mẫu mốc lấy loại mốc từ danh mục thay vì suy từ quy trình có sẵn, nên loại mốc mới dùng được ngay. Test trong `service/test/catalog.test.mjs`
- **feat(contract): suggest each milestone of a rule set** — `GET /templates/rule-sets` trả thêm `milestones`: mỗi loại mốc bộ luật chấm được kèm tên, chứng từ, áp phạt, ngày gợi ý (lấy từ các mẫu mốc sẵn có của bộ luật, Data Pack trước), theo thứ tự trong hợp đồng; màn Loại hợp đồng dùng để quản trị tích chọn mốc thay vì gõ từng dòng
- **feat(contract): render the draft sample as a PDF like CodeCash** — `POST /contracts/samples` trả bản PDF của bản nháp cho khung xem trước bên cạnh form soạn (CodeCash `POST /contract-samples`): cùng chữ và cách trình bày của `sample_contract.py` (quốc hiệu, căn cứ, bảng điều khoản, 13 điều, bảng mốc sau Điều 4, danh sách người ký, trang chữ ký `VỊ TRÍ KÝ nn`, số trang từ trang 2), tiền theo đồng; vẽ bằng pdfkit với phông Liberation Serif (SIL OFL, `service/assets/fonts`) thay cho DOCX + LibreOffice; thiếu mốc thì cắt từ mẫu mốc của loại; `Dockerfile` chép `service/assets`. Test `service/test/samples.test.mjs`
- **feat(contract): manage contract types and milestone templates as data** — loại hợp đồng không còn cố định 4 loại trong mã: collection `contract-types` (4 loại Data Pack nạp sẵn) với `GET`, `POST /templates/contract-types`, `PATCH /templates/contract-types/{code}` (quản trị hệ thống); mỗi loại khai bộ luật của decision và mẫu mốc mặc định. Mỗi loại có nhiều mẫu mốc: `POST /templates/workflows`, `PATCH /templates/workflows/{id}` (`milestone-templates:*`), seed thêm một quy trình ngắn cho mỗi loại; giai đoạn được kiểm (1..n, tổng 100.00, hạn không lùi, chứng từ trong danh mục, loại mốc phải có trong bộ luật để decision chấm được: `MILESTONE_TYPE_NOT_IN_RULE_SET`). `POST`, `PATCH /contracts` nhận `workflowId`; loại không còn dùng là 422 `INVALID_OPTION`; đổi ngày, giá trị thì cắt lại mốc từ quy trình của bản nháp (trước đây luôn lấy quy trình chuẩn). `GET /templates/rule-sets` cho biết loại mốc của từng bộ luật. Test `service/test/catalog.test.mjs`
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
