import { TYPE_RULE_SETS } from "./rule-sets";

/**
 * Seed data of the templates (TV2 task 4).
 *
 * Contract templates: the four signing orders (who signs first), with their signer roles and
 * default terms.
 *
 * Milestone workflows: the four Data Pack workflows, derived once from
 * `BangD-Case4/.../01_data/milestones.csv`: per stage the most frequent payment share, the
 * required events, the late-penalty flag and the median days from the contract start to the due
 * date. Every workflow totals 100.00 (NGHIEP_VU.md: tổng payment_percent = 100%).
 */

export const CONTRACT_TEMPLATES = "contract-templates";
export const MILESTONE_TEMPLATES = "milestone-templates";
/** The contract types an administrator manages (name, rule set, default milestone template). */
export const CONTRACT_TYPE_ROWS = "contract-types";
/** Milestone types per rule set (`<ruleSetId>:<type>`): what a stage may be, managed as data. */
export const MILESTONE_TYPE_ROWS = "milestone-types";
/** The business documents a milestone may require, each with the party that submits it. */
export const EVIDENCE_TYPE_ROWS = "evidence-types";
/** The approval tiers by contract value (one row, `APPROVAL_TIERS_ID`), the administrator edits. */
export const APPROVAL_TIER_ROWS = "approval-tiers";
export const APPROVAL_TIERS_ID = "DEFAULT";
/** The company playbook of standard terms, one row per company plus the platform's `DEFAULT`. */
export const TERM_STANDARD_ROWS = "term-standards";
/** Organization of the shared seed rows; a company's own copies (N2) carry its own id. */
export const PLATFORM_ORG = "OPS";

/** A contract type code: the four seeded ones or any an administrator adds (`contract-types`). */
export type ContractType = string;

export interface StageSeed {
  sequence: number;
  type: string;
  name: string;
  paymentPercent: string;
  eventTypes: string[];
  latePenalty: boolean;
  offsetDays: number;
  approval: "CONTRACT" | "NONE";
}

export interface WorkflowSeed {
  id: string;
  name: string;
  description: string;
  contractType: ContractType;
  ruleSetId: string;
  ruleSetVersion: string;
  stages: StageSeed[];
}

/** Defaults every seed template shares. */
const TEMPLATE_DEFAULTS = {
  contractType: "GOODS_SUPPLY" as ContractType,
  ...TYPE_RULE_SETS.GOODS_SUPPLY,
  approvalPolicy: "SINGLE_BUYER_APPROVAL",
  valueVnd: "1000000000",
  graceDays: 5,
  penaltyRatePct: "0.10",
  maxPenaltyPct: "8.00",
  active: true,
  documentBody: "",
  description: "",
  origin: "SEED",
};

export const contractTemplateSeeds = () =>
  [
    ["SINGLE_SIGNER", "Một người ký", "CONTRACT_OWNER"],
    ["BUYER_FIRST", "Bên mua ký trước", "CONTRACT_OWNER;SUPPLIER"],
    ["SUPPLIER_FIRST", "Nhà cung cấp ký trước", "SUPPLIER;CONTRACT_OWNER"],
    ["THREE_PARTY", "Ba người ký", "SUPPLIER;FINANCE_APPROVER;CONTRACT_OWNER"],
    // No fixed signing order: the drafter picks the signers and their turns in step 3.
    ["CUSTOM", "Tuỳ chỉnh (tự chọn người ký)", ""],
  ].map(([id, name, signerRoles]) => ({
    ...TEMPLATE_DEFAULTS,
    id,
    code: id,
    name,
    signerRoles,
    organizationId: PLATFORM_ORG,
  }));

const stage = (
  sequence: number,
  type: string,
  name: string,
  paymentPercent: string,
  events: string,
  latePenalty: boolean,
  offsetDays: number,
): StageSeed => ({
  sequence,
  type,
  name,
  paymentPercent,
  eventTypes: events.split(";"),
  latePenalty,
  offsetDays,
  approval: "CONTRACT",
});

export const workflowSeeds = (): WorkflowSeed[] => [
  {
    id: "WF_GOODS_4STAGE",
    name: "Cung cấp hàng hoá: 4 giai đoạn",
    description: "Ký, giao hàng, nghiệm thu, hết bảo hành (Data Pack).",
    contractType: "GOODS_SUPPLY",
    ...TYPE_RULE_SETS.GOODS_SUPPLY,
    stages: [
      stage(
        1,
        "SIGNING",
        "Contract Signing",
        "20.00",
        "CONTRACT_SIGNED",
        false,
        5,
      ),
      stage(
        2,
        "DELIVERY",
        "Goods Delivery",
        "40.00",
        "DELIVERY;INVOICE",
        true,
        45,
      ),
      stage(
        3,
        "ACCEPTANCE",
        "Goods Acceptance",
        "30.00",
        "ACCEPTANCE",
        true,
        64,
      ),
      stage(
        4,
        "WARRANTY",
        "Warranty Completion",
        "10.00",
        "WARRANTY_COMPLETED",
        false,
        94,
      ),
    ],
  },
  {
    id: "WF_SERVICE_4STAGE",
    name: "Dịch vụ: 4 giai đoạn",
    description:
      "Khởi động, bàn giao giữa kỳ, nghiệm thu cuối, đóng hỗ trợ (Data Pack).",
    contractType: "SERVICES",
    ...TYPE_RULE_SETS.SERVICES,
    stages: [
      stage(
        1,
        "KICKOFF",
        "Service Kickoff",
        "15.00",
        "CONTRACT_SIGNED;KICKOFF_CONFIRMED",
        false,
        12,
      ),
      stage(
        2,
        "INTERIM_DELIVERY",
        "Interim Deliverable",
        "35.00",
        "DELIVERY;INVOICE",
        true,
        68,
      ),
      stage(
        3,
        "FINAL_ACCEPTANCE",
        "Final Service Acceptance",
        "40.00",
        "ACCEPTANCE;INVOICE",
        true,
        123,
      ),
      stage(
        4,
        "WARRANTY_CLOSE",
        "Warranty / Support Close",
        "10.00",
        "WARRANTY_COMPLETED",
        false,
        150,
      ),
    ],
  },
  {
    id: "WF_SOFTWARE_5STAGE",
    name: "Triển khai phần mềm: 5 giai đoạn",
    description: "Ký, duyệt yêu cầu, UAT, go-live, hết bảo hành (Data Pack).",
    contractType: "SOFTWARE_IMPLEMENTATION",
    ...TYPE_RULE_SETS.SOFTWARE_IMPLEMENTATION,
    stages: [
      stage(
        1,
        "SIGNING",
        "Contract Signing",
        "10.00",
        "CONTRACT_SIGNED",
        false,
        9,
      ),
      stage(
        2,
        "REQUIREMENTS_APPROVAL",
        "Requirements Approval",
        "15.00",
        "REQUIREMENTS_APPROVED",
        true,
        49,
      ),
      stage(
        3,
        "UAT_PASS",
        "User Acceptance Test Passed",
        "25.00",
        "UAT_PASSED;INVOICE",
        true,
        130,
      ),
      stage(
        4,
        "GO_LIVE_ACCEPTANCE",
        "Go-Live Acceptance",
        "40.00",
        "GO_LIVE;ACCEPTANCE;INVOICE",
        true,
        184,
      ),
      stage(
        5,
        "WARRANTY_CLOSE",
        "Warranty Close",
        "10.00",
        "WARRANTY_COMPLETED",
        false,
        224,
      ),
    ],
  },
  {
    id: "WF_MAINTENANCE_3STAGE",
    name: "Bảo trì: 3 giai đoạn",
    description: "Kích hoạt, hoàn thành dịch vụ, nghiệm thu cuối (Data Pack).",
    contractType: "MAINTENANCE",
    ...TYPE_RULE_SETS.MAINTENANCE,
    stages: [
      stage(
        1,
        "ACTIVATION",
        "Maintenance Activation",
        "30.00",
        "CONTRACT_SIGNED;SERVICE_ACTIVATED",
        false,
        14,
      ),
      stage(
        2,
        "SERVICE_COMPLETION",
        "Maintenance Service Completion",
        "50.00",
        "SERVICE_COMPLETED;INVOICE",
        true,
        179,
      ),
      stage(
        3,
        "FINAL_ACCEPTANCE",
        "Final Maintenance Acceptance",
        "20.00",
        "ACCEPTANCE",
        true,
        236,
      ),
    ],
  },
  // Second choices per type (TV2): the same rule set, so decision has a scope for every stage.
  {
    id: "WF_GOODS_2STAGE",
    name: "Cung cấp hàng hoá: giao một lần",
    description: "Ký rồi giao và nghiệm thu một lần, không giữ tiền bảo hành.",
    contractType: "GOODS_SUPPLY",
    ...TYPE_RULE_SETS.GOODS_SUPPLY,
    stages: [
      stage(
        1,
        "SIGNING",
        "Contract Signing",
        "30.00",
        "CONTRACT_SIGNED",
        false,
        5,
      ),
      stage(
        2,
        "ACCEPTANCE",
        "Delivery and Acceptance",
        "70.00",
        "DELIVERY;ACCEPTANCE;INVOICE",
        true,
        45,
      ),
    ],
  },
  {
    id: "WF_SERVICE_3STAGE",
    name: "Dịch vụ: 3 giai đoạn, không giữ bảo hành",
    description: "Khởi động, bàn giao giữa kỳ, nghiệm thu cuối.",
    contractType: "SERVICES",
    ...TYPE_RULE_SETS.SERVICES,
    stages: [
      stage(
        1,
        "KICKOFF",
        "Service Kickoff",
        "20.00",
        "CONTRACT_SIGNED;KICKOFF_CONFIRMED",
        false,
        12,
      ),
      stage(
        2,
        "INTERIM_DELIVERY",
        "Interim Deliverable",
        "30.00",
        "DELIVERY;INVOICE",
        true,
        68,
      ),
      stage(
        3,
        "FINAL_ACCEPTANCE",
        "Final Service Acceptance",
        "50.00",
        "ACCEPTANCE;INVOICE",
        true,
        123,
      ),
    ],
  },
  {
    id: "WF_SOFTWARE_3STAGE",
    name: "Triển khai phần mềm: rút gọn 3 giai đoạn",
    description:
      "Ký, UAT đạt, go-live; không tách bước duyệt yêu cầu và bảo hành.",
    contractType: "SOFTWARE_IMPLEMENTATION",
    ...TYPE_RULE_SETS.SOFTWARE_IMPLEMENTATION,
    stages: [
      stage(
        1,
        "SIGNING",
        "Contract Signing",
        "20.00",
        "CONTRACT_SIGNED",
        false,
        9,
      ),
      stage(
        2,
        "UAT_PASS",
        "User Acceptance Test Passed",
        "40.00",
        "UAT_PASSED;INVOICE",
        true,
        130,
      ),
      stage(
        3,
        "GO_LIVE_ACCEPTANCE",
        "Go-Live Acceptance",
        "40.00",
        "GO_LIVE;ACCEPTANCE;INVOICE",
        true,
        184,
      ),
    ],
  },
  {
    id: "WF_MAINTENANCE_2STAGE",
    name: "Bảo trì: 2 giai đoạn",
    description: "Kích hoạt rồi chi phần còn lại khi hoàn thành dịch vụ.",
    contractType: "MAINTENANCE",
    ...TYPE_RULE_SETS.MAINTENANCE,
    stages: [
      stage(
        1,
        "ACTIVATION",
        "Maintenance Activation",
        "40.00",
        "CONTRACT_SIGNED;SERVICE_ACTIVATED",
        false,
        14,
      ),
      stage(
        2,
        "SERVICE_COMPLETION",
        "Maintenance Service Completion",
        "60.00",
        "SERVICE_COMPLETED;INVOICE",
        true,
        179,
      ),
    ],
  },
];

/** The four Data Pack types: their rule set and the workflow a new draft starts from. */
/**
 * What each seed type covers: people pick a type by it, and the contract reader matches a contract
 * to a type by it (the name alone does not tell "thiết kế, thi công" from "cung cấp"). Each says
 * what the contract buys, the phrases it uses, how it pays, and which neighbour takes the
 * contracts it does not cover, so the reader can tell neighbours apart.
 */
export const TYPE_DESCRIPTIONS: Record<string, string> = {
  GOODS_SUPPLY:
    'Mua đứt hàng hoá, vật tư, máy móc, thiết bị: quyền sở hữu chuyển sang bên mua. Hợp đồng hay ghi "mua bán", "cung cấp", "cung ứng", "bên bán giao hàng"; có thể kèm vận chuyển, lắp đặt, chạy thử, bảo hành. Trả theo giao hàng, nghiệm thu, hết bảo hành. Không dùng khi chỉ thuê (không chuyển quyền sở hữu), khi làm phần mềm theo yêu cầu (Triển khai phần mềm) hay bảo trì định kỳ (Bảo trì).',
  SERVICES:
    'Thuê bên ngoài làm một công việc có kết quả bàn giao: tư vấn, khảo sát, thiết kế, thi công, xây lắp, cải tạo, sửa chữa một lần, đào tạo, tổ chức sự kiện. Hợp đồng hay ghi "dịch vụ", "thực hiện công việc", "giao nhận thầu", "bên nhận thầu". Trả theo giai đoạn: tạm ứng khi khởi động, bàn giao giữa kỳ, nghiệm thu cuối, thường giữ lại tiền bảo hành. Không dùng khi phần lớn giá trị là hàng hoá mua đứt (Cung cấp hàng hoá), là phần mềm, hệ thống công nghệ thông tin (Triển khai phần mềm), hay là bảo trì, hỗ trợ lặp lại theo kỳ (Bảo trì).',
  SOFTWARE_IMPLEMENTATION:
    'Xây dựng, tuỳ biến, triển khai hoặc tích hợp phần mềm, hệ thống công nghệ thông tin theo yêu cầu bên mua. Hợp đồng hay ghi "phát triển phần mềm", "triển khai hệ thống", "tích hợp", "phân tích yêu cầu", "kiểm thử chấp nhận (UAT)", "vận hành chính thức (go-live)". Trả theo duyệt yêu cầu, qua UAT, go-live, hết bảo hành. Không dùng khi chỉ mua bản quyền hay thiết bị công nghệ thông tin có sẵn (Cung cấp hàng hoá), hay chỉ thuê bao, bảo trì, hỗ trợ phần mềm đang chạy (Bảo trì).',
  MAINTENANCE:
    'Bảo trì, bảo dưỡng định kỳ, hỗ trợ kỹ thuật hoặc thuê bao cho máy móc, hệ thống, phần mềm bên mua đang dùng, trong một thời hạn (tháng, quý, năm). Hợp đồng hay ghi "bảo trì", "bảo dưỡng định kỳ", "hỗ trợ kỹ thuật", "cam kết chất lượng dịch vụ (SLA)", "gia hạn thuê bao". Trả khi kích hoạt dịch vụ, rồi theo từng kỳ hoặc khi hết thời hạn. Không dùng cho bảo hành đi kèm khi mua hàng (thuộc hợp đồng mua hàng đó) hay sửa chữa một lần có bàn giao (Dịch vụ).',
};

/** The descriptions earlier seeds wrote: a seed type still carrying one gets the current text. */
export const PREVIOUS_TYPE_DESCRIPTIONS: Record<string, string[]> = {
  GOODS_SUPPLY: [
    "Mua bán, cung cấp hàng hoá, vật tư, máy móc, thiết bị: bên bán giao hàng, bên mua kiểm tra, nghiệm thu rồi thanh toán; có thể kèm lắp đặt và bảo hành.",
  ],
  SERVICES: [
    "Thuê bên ngoài thực hiện một dịch vụ hoặc công việc: tư vấn, thiết kế, thi công, cải tạo, đào tạo, vận hành; trả theo giai đoạn bàn giao và nghiệm thu, thường giữ lại tiền bảo hành.",
  ],
  SOFTWARE_IMPLEMENTATION: [
    "Xây dựng, triển khai hoặc tích hợp phần mềm, hệ thống công nghệ thông tin: duyệt yêu cầu, kiểm thử chấp nhận (UAT), chạy chính thức, bảo hành.",
  ],
  MAINTENANCE: [
    "Bảo trì, bảo dưỡng, hỗ trợ kỹ thuật cho máy móc, hệ thống hoặc phần mềm đang dùng, theo kỳ hoặc theo cam kết dịch vụ; trả khi kích hoạt và khi hoàn thành từng kỳ.",
  ],
};

export const contractTypeSeeds = () =>
  (
    [
      ["GOODS_SUPPLY", "Cung cấp hàng hoá", "WF_GOODS_4STAGE"],
      ["SERVICES", "Dịch vụ", "WF_SERVICE_4STAGE"],
      ["SOFTWARE_IMPLEMENTATION", "Triển khai phần mềm", "WF_SOFTWARE_5STAGE"],
      ["MAINTENANCE", "Bảo trì", "WF_MAINTENANCE_3STAGE"],
    ] as const
  ).map(([code, name, defaultWorkflowId]) => ({
    id: code,
    code,
    name,
    description: TYPE_DESCRIPTIONS[code],
    ...TYPE_RULE_SETS[code],
    legalProfile: "COMMERCIAL",
    defaultWorkflowId,
    active: true,
    organizationId: PLATFORM_ORG,
    origin: "SEED",
  }));
