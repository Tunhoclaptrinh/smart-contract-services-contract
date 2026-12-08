/**
 * When each Data Pack milestone type happens, in the words contracts use, for the catalogue's
 * description. The model that suggests milestones from a company's own contract (`POST
 * /contracts/milestone-suggestions`) matches each instalment against these; an administrator can
 * reword them on the milestone types screen.
 *
 * Each one says when the instalment is paid, the phrases contracts use for it, and where it ends
 * and its neighbour begins (delivery or acceptance, interim or final), since the model picks
 * between neighbours by that line.
 */
export const MILESTONE_DESCRIPTIONS: Record<string, string> = {
  SIGNING:
    'Khi hoặc ngay sau khi hai bên ký hợp đồng, trước khi bắt đầu thực hiện: tạm ứng, đặt cọc, trả trước. Hợp đồng hay ghi "tạm ứng", "đặt cọc", "trong vòng N ngày kể từ ngày ký hợp đồng", có khi kèm "sau khi nhận bảo lãnh tạm ứng". Đợt trả gắn với giao hàng hay nghiệm thu thì không phải mốc này.',
  DELIVERY:
    'Bên bán giao hàng hoá, thiết bị, vật tư đến nơi bên mua chỉ định; hai bên ký biên bản giao nhận, bên bán xuất hoá đơn. Hợp đồng hay ghi "giao hàng", "giao nhận hàng hoá", "biên bản giao nhận", "hàng về đến kho". Chỉ là nhận hàng, chưa kiểm tra chất lượng, lắp đặt hay chạy thử; đợt trả sau khi kiểm tra, chạy thử đạt là Nghiệm thu.',
  ACCEPTANCE:
    'Bên mua kiểm tra, lắp đặt, chạy thử xong và xác nhận hàng hoá hoặc công việc đạt yêu cầu bằng biên bản nghiệm thu. Hợp đồng hay ghi "nghiệm thu", "chạy thử đạt", "nghiệm thu bàn giao đưa vào sử dụng", "thanh lý hợp đồng". Khác Giao hàng: nghiệm thu là sau khi đã kiểm tra chất lượng.',
  WARRANTY:
    'Hết thời hạn bảo hành hàng hoá: bên mua trả phần tiền đã giữ lại (thường 5–10%) khi bảo hành kết thúc. Hợp đồng hay ghi "giữ lại … cho đến khi hết thời hạn bảo hành", "sau khi kết thúc thời gian bảo hành", "hoàn tất bảo hành". Không phải lúc bắt đầu bảo hành; nộp chứng thư bảo lãnh bảo hành để nhận tiền sớm không phải mốc này.',
  KICKOFF:
    'Bắt đầu thực hiện dịch vụ hoặc dự án: họp khởi động, hai bên thống nhất kế hoạch, bên mua xác nhận khởi động. Hợp đồng hay ghi "khởi động dự án", "biên bản họp khởi động", "tạm ứng sau khi ký hợp đồng". Trong hợp đồng dịch vụ, khoản tạm ứng ngay sau khi ký cũng là mốc này.',
  INTERIM_DELIVERY:
    'Bàn giao một phần công việc trước khi xong toàn bộ: một giai đoạn, một hạng mục, báo cáo giữa kỳ, bản thiết kế sơ bộ, khối lượng hoàn thành từng đợt. Hợp đồng hay ghi "giai đoạn 1", "hoàn thành hạng mục", "báo cáo giữa kỳ", "nghiệm thu từng phần", "theo khối lượng hoàn thành". Đợt khi toàn bộ công việc xong là Nghiệm thu cuối.',
  FINAL_ACCEPTANCE:
    'Toàn bộ công việc hoặc dịch vụ hoàn thành và bên mua ký biên bản nghiệm thu cuối cùng; thường là đợt trả lớn cuối, trước phần tiền giữ lại bảo hành. Hợp đồng hay ghi "nghiệm thu hoàn thành", "nghiệm thu tổng thể", "bàn giao toàn bộ", "quyết toán", "thanh lý hợp đồng"; với bảo trì là khi hết thời hạn hợp đồng. Chỉ một phần, một giai đoạn là Bàn giao giữa kỳ.',
  WARRANTY_CLOSE:
    'Hết thời hạn bảo hành hoặc hỗ trợ sau bàn giao của dịch vụ, phần mềm: bên mua trả phần tiền đã giữ lại. Hợp đồng hay ghi "giữ lại …% đến hết thời hạn bảo hành", "sau thời gian hỗ trợ", "hoàn tất bảo hành". Không phải lúc bắt đầu bảo hành.',
  REQUIREMENTS_APPROVAL:
    'Bên mua phê duyệt kết quả khảo sát, tài liệu đặc tả yêu cầu (SRS), thiết kế hệ thống hoặc kế hoạch triển khai phần mềm. Hợp đồng hay ghi "phê duyệt tài liệu yêu cầu", "duyệt thiết kế", "biên bản xác nhận yêu cầu", "hoàn thành khảo sát". Là bước giấy tờ đầu dự án, chưa có phần mềm chạy được.',
  UAT_PASS:
    'Bên mua kiểm thử phần mềm với nghiệp vụ, dữ liệu thật và ký biên bản kiểm thử chấp nhận (UAT) đạt. Hợp đồng hay ghi "kiểm thử chấp nhận", "UAT", "chạy thử nghiệm", "biên bản kiểm thử". Chưa phải vận hành chính thức: đợt khi hệ thống chạy thật là Nghiệm thu vận hành.',
  GO_LIVE_ACCEPTANCE:
    'Hệ thống phần mềm đưa vào vận hành chính thức (go-live) cho người dùng thật và được bên mua nghiệm thu. Hợp đồng hay ghi "vận hành chính thức", "go-live", "đưa vào sử dụng", "nghiệm thu hoàn thành hệ thống", "bàn giao hệ thống".',
  ACTIVATION:
    'Bắt đầu kỳ dịch vụ bảo trì, hỗ trợ hoặc thuê bao: dịch vụ được kích hoạt, tài khoản được mở hoặc bên bán xác nhận bắt đầu bảo trì. Hợp đồng hay ghi "tạm ứng", "thanh toán trước", "đầu kỳ", "sau khi ký hợp đồng và kích hoạt dịch vụ". Trong hợp đồng bảo trì, khoản trả ngay sau khi ký cũng là mốc này.',
  SERVICE_COMPLETION:
    'Bên bán hoàn thành một kỳ (tháng, quý) hoặc toàn bộ khối lượng bảo trì, hỗ trợ đã cam kết, có xác nhận hoàn thành và hoá đơn. Hợp đồng hay ghi "thanh toán theo quý", "cuối mỗi kỳ", "sau khi hoàn thành đợt bảo trì", "biên bản xác nhận khối lượng".',
};

/** The "Mốc khác" every rule set offers: what the model reads, then the rule people need. */
export const CUSTOM_MILESTONE_DESCRIPTION =
  "Điều kiện chi không khớp mốc nào khác, ví dụ nộp bảo lãnh, xin được giấy phép, hoàn tất một thủ tục. Người soạn tự đặt tên; luôn do người bên mua duyệt trước khi chi.";

/**
 * The descriptions earlier seeds wrote. A seed row still carrying one of them was never reworded
 * by an administrator, so the next start gives it the current text; any other text stays.
 */
export const PREVIOUS_MILESTONE_DESCRIPTIONS: Record<string, string[]> = {
  SIGNING: [
    "Hai bên ký hợp đồng. Đợt trả khi hoặc ngay sau khi ký: tạm ứng, đặt cọc, thanh toán trước khi bắt đầu thực hiện.",
  ],
  DELIVERY: [
    "Nhà cung cấp giao hàng hoá, thiết bị, vật tư cho bên mua. Đợt trả khi giao hàng, có biên bản giao hàng và hoá đơn.",
  ],
  ACCEPTANCE: [
    "Bên mua kiểm tra hàng hoá hoặc công việc đạt yêu cầu và ký biên bản nghiệm thu. Đợt trả khi nghiệm thu, hoàn thành, bàn giao.",
  ],
  WARRANTY: [
    "Hết thời hạn bảo hành hàng hoá. Đợt trả phần tiền bên mua giữ lại làm bảo hành, khi kết thúc bảo hành.",
  ],
  KICKOFF: [
    "Bắt đầu thực hiện dịch vụ: khởi động, triển khai dự án. Đợt trả khi khởi động, hoặc tạm ứng dịch vụ.",
  ],
  INTERIM_DELIVERY: [
    "Bàn giao một phần, một giai đoạn hoặc sản phẩm trung gian của dịch vụ (báo cáo giữa kỳ, hạng mục giai đoạn đầu).",
  ],
  FINAL_ACCEPTANCE: [
    "Nghiệm thu toàn bộ, nghiệm thu cuối cùng khi dịch vụ hoặc công việc hoàn thành.",
  ],
  WARRANTY_CLOSE: [
    "Kết thúc thời hạn bảo hành, bảo trì. Đợt trả phần tiền giữ lại bảo hành.",
  ],
  REQUIREMENTS_APPROVAL: [
    "Bên mua phê duyệt tài liệu yêu cầu, đặc tả hoặc thiết kế của phần mềm.",
  ],
  UAT_PASS: [
    "Phần mềm qua kiểm thử chấp nhận người dùng (UAT) do bên mua thực hiện.",
  ],
  GO_LIVE_ACCEPTANCE: [
    "Hệ thống phần mềm chạy chính thức (go-live) và được bên mua chấp nhận.",
  ],
  ACTIVATION: ["Kích hoạt, bắt đầu cung cấp dịch vụ bảo trì hoặc thuê bao."],
  SERVICE_COMPLETION: [
    "Hoàn thành một kỳ hoặc toàn bộ dịch vụ bảo trì theo cam kết.",
  ],
  OTHER: [
    "Mốc người soạn tự đặt tên; luôn do người bên mua duyệt trước khi chi.",
  ],
};

/**
 * The description a seed row should carry: the current text when it has none or still has one an
 * earlier seed wrote, else the administrator's own (undefined: leave it).
 */
export function refreshedDescription(
  current: unknown,
  latest: string | undefined,
  previous: readonly string[] = [],
): string | undefined {
  if (!latest) return undefined;
  const text = typeof current === "string" ? current : "";
  return !text || previous.includes(text) ? latest : undefined;
}
