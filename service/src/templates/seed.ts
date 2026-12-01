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
/** Organization of the shared seed rows; a company's own copies (N2) carry its own id. */
export const PLATFORM_ORG = "OPS";

export type ContractType =
  "GOODS_SUPPLY" | "SERVICES" | "SOFTWARE_IMPLEMENTATION" | "MAINTENANCE";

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
];
