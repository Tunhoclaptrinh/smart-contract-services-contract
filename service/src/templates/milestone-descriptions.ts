/**
 * When each Data Pack milestone type happens, in the words contracts use, for the catalogue's
 * description. The model that suggests milestones from a company's own contract (`POST
 * /contracts/milestone-suggestions`) matches each instalment against these; an administrator can
 * reword them on the milestone types screen.
 */
export const MILESTONE_DESCRIPTIONS: Record<string, string> = {
  SIGNING:
    "Hai bên ký hợp đồng. Đợt trả khi hoặc ngay sau khi ký: tạm ứng, đặt cọc, thanh toán trước khi bắt đầu thực hiện.",
  DELIVERY:
    "Nhà cung cấp giao hàng hoá, thiết bị, vật tư cho bên mua. Đợt trả khi giao hàng, có biên bản giao hàng và hoá đơn.",
  ACCEPTANCE:
    "Bên mua kiểm tra hàng hoá hoặc công việc đạt yêu cầu và ký biên bản nghiệm thu. Đợt trả khi nghiệm thu, hoàn thành, bàn giao.",
  WARRANTY:
    "Hết thời hạn bảo hành hàng hoá. Đợt trả phần tiền bên mua giữ lại làm bảo hành, khi kết thúc bảo hành.",
  KICKOFF:
    "Bắt đầu thực hiện dịch vụ: khởi động, triển khai dự án. Đợt trả khi khởi động, hoặc tạm ứng dịch vụ.",
  INTERIM_DELIVERY:
    "Bàn giao một phần, một giai đoạn hoặc sản phẩm trung gian của dịch vụ (báo cáo giữa kỳ, hạng mục giai đoạn đầu).",
  FINAL_ACCEPTANCE:
    "Nghiệm thu toàn bộ, nghiệm thu cuối cùng khi dịch vụ hoặc công việc hoàn thành.",
  WARRANTY_CLOSE:
    "Kết thúc thời hạn bảo hành, bảo trì. Đợt trả phần tiền giữ lại bảo hành.",
  REQUIREMENTS_APPROVAL:
    "Bên mua phê duyệt tài liệu yêu cầu, đặc tả hoặc thiết kế của phần mềm.",
  UAT_PASS:
    "Phần mềm qua kiểm thử chấp nhận người dùng (UAT) do bên mua thực hiện.",
  GO_LIVE_ACCEPTANCE:
    "Hệ thống phần mềm chạy chính thức (go-live) và được bên mua chấp nhận.",
  ACTIVATION: "Kích hoạt, bắt đầu cung cấp dịch vụ bảo trì hoặc thuê bao.",
  SERVICE_COMPLETION:
    "Hoàn thành một kỳ hoặc toàn bộ dịch vụ bảo trì theo cam kết.",
};
