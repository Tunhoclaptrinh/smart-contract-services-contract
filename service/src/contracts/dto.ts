import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  ValidateIf,
} from "class-validator";
import { VND_PATTERN } from "@sc/nest-common";
import { ACTIONS, type Action } from "./transitions";

/**
 * Request bodies of /contracts (first layer: shape, openapi.yaml). ContractsService checks the
 * meaning again with the chassis' draftProblems (dates, penalty, legal cap) and the signer rules.
 */
/** The Data Pack types, seeded into `contract-types`; an administrator may add more. */
export const CONTRACT_TYPES = [
  "GOODS_SUPPLY",
  "SERVICES",
  "SOFTWARE_IMPLEMENTATION",
  "MAINTENANCE",
] as const;
/** A contract type code; the service checks it names an active type (`contract-types`). */
export type ContractType = string;
/** The shape of a type code; whether it exists is the service's check (422 INVALID_OPTION). */
export const CONTRACT_TYPE_CODE = /^[A-Z][A-Z0-9_]{1,39}$/;
/** The shape of a milestone template (workflow) id. */
/** A Vietnamese tax code (mã số thuế): 10 digits, or 10 and a 3-digit branch. */
export const TAX_CODE = /^\d{10}(-\d{3})?$/;
export const WORKFLOW_ID = /^[A-Z][A-Z0-9_]{1,59}$/;
export const APPROVAL_POLICIES = [
  "AUTO_IF_ALL_CONDITIONS",
  "SINGLE_BUYER_APPROVAL",
  "DUAL_APPROVAL",
  "FINANCE_PLUS_OWNER",
] as const;
export const CONTRACT_STATES = [
  "DRAFT",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "AGREED",
  "SIGNING",
  "ACTIVE",
  "CANCELLED",
] as const;

/**
 * The business documents of the Data Pack, seeded into the evidence catalogue
 * (`/templates/evidence-types`), which drafts are checked against since documents became data.
 */
export const EVENT_TYPES = [
  "CONTRACT_SIGNED",
  "KICKOFF_CONFIRMED",
  "REQUIREMENTS_APPROVED",
  "UAT_PASSED",
  "ACCEPTANCE",
  "DELIVERY",
  "INVOICE",
  "GO_LIVE",
  "SERVICE_ACTIVATED",
  "SERVICE_COMPLETED",
  "WARRANTY_COMPLETED",
] as const;

/** A document code as the catalogue holds it ("ACCEPTANCE"). */
const EVIDENCE_CODE = /^[A-Z][A-Z0-9_]{1,39}$/;
const DECIMAL = /^\d{1,7}(?:[.,]\d{1,2})?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The most appendices a contract carries (CodeCash `MAX_APPENDICES`). */
export const MAX_APPENDICES = 20;
/** The largest contract file signing stores (signing `DOCUMENT_MAX_BYTES`, BR-A11). */
export const DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;

/**
 * A file of the contract stored by signing (`POST /documents`, TV3): its id there and what the
 * drafter sees of it. Contract keeps the reference only; signing keeps and checks the bytes.
 */
export class DocumentRefDto {
  @IsString() @IsNotEmpty() @MaxLength(64) id!: string;
  @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @IsIn(["PDF", "DOCX"]) kind!: "PDF" | "DOCX";
  @IsInt() @Min(0) @Max(DOCUMENT_MAX_BYTES) size!: number;
}

/**
 * A supplier company with no account yet, as the contract names it: the draft keeps it until a
 * company with the same tax code registers (event `organization.registered`) or the drafter picks
 * one; the draft cannot go to the supplier before that.
 */
export class PendingSupplierDto {
  @IsString() @IsNotEmpty() @MaxLength(250) name!: string;
  /** Vietnamese tax code: 10 digits, or 10 and a 3-digit branch ("0312345678-001"). */
  @IsString() @Matches(TAX_CODE) taxCode!: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
}

export class SignerDto {
  @IsIn(["BUYER", "SUPPLIER"])
  party!: "BUYER" | "SUPPLIER";

  @IsString()
  @MaxLength(60)
  userId!: string;
}

/** Terms that are optional both on create (the template fills them) and on edit. */
class ContractTermsDto {
  @Transform(({ obj, key }) => obj[key], { toClassOnly: true })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  @Matches(/^[A-Za-z][A-Za-z0-9_-]*$/)
  ruleSetId?: string;

  // Preserve JSON types: the global pipe otherwise turns numeric names into strings.
  @Transform(({ obj, key }) => obj[key], { toClassOnly: true })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(250)
  @Matches(/\S/)
  supplierName?: string;

  @IsOptional() @IsString() @MaxLength(60) reviewerId?: string;
  @IsOptional()
  @IsIn(APPROVAL_POLICIES)
  approvalPolicy?: (typeof APPROVAL_POLICIES)[number];
  @IsOptional() @IsInt() @Min(0) @Max(60) graceDays?: number;
  @IsOptional() @IsString() @Matches(DECIMAL) penaltyRatePct?: string;
  @IsOptional() @IsString() @Matches(DECIMAL) maxPenaltyPct?: string;
  @IsOptional() @IsInt() @Min(1) @Max(180) paymentTermDays?: number | null;
  @IsOptional()
  @IsString()
  @Matches(DECIMAL)
  latePaymentRatePct?: string | null;
  @IsOptional() @IsString() @MaxLength(50000) documentBody?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => SignerDto)
  signers?: SignerDto[];
}

/** POST /contracts: the core of the contract is required, the rest comes from the template. */
export class CreateContractDto extends ContractTermsDto {
  @IsString() @IsNotEmpty() @MaxLength(60) templateId!: string;
  /** The template version the caller read (409 VERSION_CONFLICT otherwise). */
  @IsInt() @Min(1) templateVersion!: number;
  @IsString() @IsNotEmpty() @MaxLength(250) title!: string;
  @IsString() @Matches(CONTRACT_TYPE_CODE) type!: ContractType;
  /** One of the type's milestone templates; the type's default when left out. */
  @IsOptional() @IsString() @Matches(WORKFLOW_ID) workflowId?: string;
  /** The supplier company; left out when it has no account yet (`pendingSupplier` instead). */
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(60) supplierId?: string;
  @IsOptional()
  @ValidateNested()
  @Type(() => PendingSupplierDto)
  pendingSupplier?: PendingSupplierDto;
  /** Whole VND (`money-vnd.v1`), e.g. "1000000000". */
  @IsString() @Matches(VND_PATTERN) valueVnd!: string;
  @IsString() @Matches(ISO_DATE) startDate!: string;
  @IsString() @Matches(ISO_DATE) endDate!: string;
}

/** PATCH /contracts/{id}: any term, plus the version the caller read. */
export class UpdateContractDto extends ContractTermsDto {
  @IsInt() @Min(1) version!: number;
  /**
   * Another active template for the draft, as CodeCash let the drafter switch it: its signing
   * order, rule set and text are copied again. `templateVersion` is the version the caller read.
   */
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(60) templateId?: string;
  @IsOptional() @IsInt() @Min(1) templateVersion?: number;
  /** The signed document: its `id` is the `documentId` signing reads; null removes it. */
  @IsOptional()
  @ValidateNested()
  @Type(() => DocumentRefDto)
  document?: DocumentRefDto | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_APPENDICES)
  @ValidateNested({ each: true })
  @Type(() => DocumentRefDto)
  appendices?: DocumentRefDto[];
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(250) title?: string;
  @IsOptional() @IsString() @Matches(CONTRACT_TYPE_CODE) type?: ContractType;
  /** Another milestone template of the type: the milestones are cut again from it. */
  @IsOptional() @IsString() @Matches(WORKFLOW_ID) workflowId?: string;
  /** Picking a supplier company drops the pending one. */
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(60) supplierId?: string;
  /** A supplier with no account yet: replaces the supplier company until one registers. */
  @IsOptional()
  @ValidateNested()
  @Type(() => PendingSupplierDto)
  pendingSupplier?: PendingSupplierDto;
  @IsOptional() @IsString() @Matches(VND_PATTERN) valueVnd?: string;
  @IsOptional() @IsString() @Matches(ISO_DATE) startDate?: string;
  @IsOptional() @IsString() @Matches(ISO_DATE) endDate?: string;
}

/** Fields GET /contracts sorts by (`CONTRACT_LIST` in contracts.service.ts). */
export const CONTRACT_SORTS = [
  "contract",
  "buyer",
  "supplier",
  "valueVnd",
  "startDate",
  "updatedAt",
] as const;

/**
 * GET /contracts: the shared list query of the chassis (`runList`, as the CodeCash list): page,
 * search, `filters` as JSON (`{"type":["SERVICES"]}`), sort. `status` and `pageSize` stay for
 * the callers written before.
 */
export class ListContractsDto {
  @IsOptional() @IsIn(CONTRACT_STATES) status?: string;
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
  @IsOptional() @IsString() @MaxLength(4000) filters?: string;
  @IsOptional() @IsIn(CONTRACT_SORTS) sortBy?: (typeof CONTRACT_SORTS)[number];
  @IsOptional() @IsIn(["asc", "desc"]) sortOrder?: "asc" | "desc";
}

export class MilestoneDutyDto {
  @IsInt() @Min(1) @Max(8) sequence!: number;
  @IsIn(["EXECUTOR", "APPROVER"]) duty!: "EXECUTOR" | "APPROVER";
}

/** One member of PUT /contracts/{id}/members (openapi.yaml `Member`). */
export class MemberDto {
  @IsString() @MaxLength(60) userId!: string;
  @IsIn(["BUYER", "SUPPLIER"]) party!: "BUYER" | "SUPPLIER";
  @IsOptional() @IsString() @MaxLength(60) role?: string;

  @IsArray()
  @ArrayMaxSize(16)
  @ValidateNested({ each: true })
  @Type(() => MilestoneDutyDto)
  duties!: MilestoneDutyDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(11)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(EVIDENCE_CODE, { each: true })
  eventTypes?: string[];
}

/** PUT /contracts/{id}/members: the whole member list, and the version read. */
export class UpdateMembersDto {
  @IsInt() @Min(1) version!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => MemberDto)
  members!: MemberDto[];
}

/** One milestone of PUT /contracts/{id}/milestones (openapi.yaml `MilestoneInput`). */
export class MilestoneEditDto {
  /** The milestone edited; left out for a new one. */
  @ValidateIf((edit: MilestoneEditDto) => edit.type === undefined)
  @IsInt()
  @Min(1)
  @Max(8)
  sequence?: number;
  /** A new milestone of this type of the contract's rule set (`/templates/milestone-types`). */
  @IsOptional() @IsString() @Matches(EVIDENCE_CODE) type?: string;
  /** What the documents must show, in the drafter's words; empty clears it. */
  @IsOptional() @IsString() @MaxLength(500) evidenceNote?: string;
  /** The name of a "Mốc khác" (type OTHER); refused on other milestones. */
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsString() @Matches(DECIMAL) paymentPercent!: string;
  @IsString() @Matches(ISO_DATE) dueDate!: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(EVIDENCE_CODE, { each: true })
  eventTypes?: string[];

  @IsOptional() @IsBoolean() latePenalty?: boolean;
  @IsOptional() @IsIn(["CONTRACT", "NONE"]) approval?: "CONTRACT" | "NONE";
}

/** PUT /contracts/{id}/milestones: every milestone of the workflow, and the version read. */
export class UpdateMilestonesDto {
  @IsInt() @Min(1) version!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => MilestoneEditDto)
  milestones!: MilestoneEditDto[];
}

/** POST /contracts/{id}/transitions: the action, the version acted on, an optional reason. */
export class TransitionDto {
  @IsIn(ACTIONS) action!: Action;
  @IsInt() @Min(1) version!: number;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

/** POST /contracts/{id}/deviation-review: approve or reject, at the version read, and why. */
export class ReviewDeviationDto {
  @IsInt() @Min(1) version!: number;
  @IsIn(["APPROVE", "REJECT"]) decision!: "APPROVE" | "REJECT";
  /** Optional for an approval; a rejection says why (422 REASON_REQUIRED). */
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

/** POST /contracts/{id}/comments: some text, not only spaces. */
export class CommentDto {
  @IsString() @MaxLength(2000) @Matches(/\S/) text!: string;
}
