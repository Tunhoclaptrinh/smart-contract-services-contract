import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { Transform } from "class-transformer";
import { VND_PATTERN } from "@sc/nest-common";
import {
  APPROVAL_POLICIES,
  CONTRACT_TYPE_CODE,
  type ContractType,
} from "../contracts/dto";

/** A percent with at most two decimals ("0.10", "8"). */
const PERCENT = /^\d{1,3}(?:[.,]\d{1,2})?$/;
/** Who signs, in order: one to four roles separated by ";" (as the seed and CodeCash store it). */
export const SIGNER_ROLES =
  /^(CONTRACT_OWNER|FINANCE_APPROVER|SECONDARY_APPROVER|LEGAL_REVIEWER|SUPPLIER)(;(CONTRACT_OWNER|FINANCE_APPROVER|SECONDARY_APPROVER|LEGAL_REVIEWER|SUPPLIER)){0,3}$/;
const RULE_SET = /^[A-Za-z][A-Za-z0-9_-]{0,59}$/;
/** A milestone template (workflow) id, as POST /contracts takes it. */
const WORKFLOW_ID = /^[A-Z][A-Z0-9_]{1,59}$/;
const trim = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

/** PATCH /templates/{id}: any term, plus the version the caller read. */
export class UpdateTemplateDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(250)
  name?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional()
  @IsString()
  @Matches(CONTRACT_TYPE_CODE)
  contractType?: ContractType;
  @IsOptional()
  @IsIn(APPROVAL_POLICIES)
  approvalPolicy?: (typeof APPROVAL_POLICIES)[number];
  /** Default contract value, whole VND (`money-vnd.v1`). */
  @IsOptional() @IsString() @Matches(VND_PATTERN) valueVnd?: string;
  @IsOptional() @IsInt() @Min(0) @Max(60) graceDays?: number;
  @IsOptional() @IsString() @Matches(PERCENT) penaltyRatePct?: string;
  @IsOptional() @IsString() @Matches(PERCENT) maxPenaltyPct?: string;
  @IsOptional() @IsString() @Matches(SIGNER_ROLES) signerRoles?: string;
  /** A rule set of this contract type; the service pins its version. */
  @IsOptional() @IsString() @Matches(RULE_SET) ruleSetId?: string;
  /** The milestone template a draft of this template starts from; null: the type's default. */
  @IsOptional()
  @IsString()
  @Matches(WORKFLOW_ID)
  workflowId?: string | null;
  @IsOptional() @IsString() @MaxLength(20000) documentBody?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsInt() @Min(1) version!: number;
}

/** POST /templates: every term required; the code is the id and never changes. */
export class CreateTemplateDto {
  @Transform(trim) @IsString() @Matches(/^[A-Za-z0-9_-]{1,60}$/) code!: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(250) name!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsString() @Matches(CONTRACT_TYPE_CODE) contractType!: ContractType;
  @IsIn(APPROVAL_POLICIES)
  approvalPolicy!: (typeof APPROVAL_POLICIES)[number];
  @IsString() @Matches(VND_PATTERN) valueVnd!: string;
  @IsInt() @Min(0) @Max(60) graceDays!: number;
  @IsString() @Matches(PERCENT) penaltyRatePct!: string;
  @IsString() @Matches(PERCENT) maxPenaltyPct!: string;
  @IsString() @Matches(SIGNER_ROLES) signerRoles!: string;
  @IsOptional() @IsString() @Matches(RULE_SET) ruleSetId?: string;
  /** The milestone template a draft of this template starts from; none: the type's default. */
  @IsOptional() @IsString() @Matches(WORKFLOW_ID) workflowId?: string;
  @IsOptional() @IsString() @MaxLength(20000) documentBody?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

/** PUT /templates/{id}/hidden: the caller's company hides a shared template, or shows it again. */
export class SetTemplateHiddenDto {
  @IsBoolean() hidden!: boolean;
}

/** GET /templates: administrators may ask for retired templates too. */
export class ListTemplatesDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === "true")
  @IsBoolean()
  includeInactive?: boolean;
}
