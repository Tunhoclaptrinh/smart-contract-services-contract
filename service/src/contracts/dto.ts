import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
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
} from "class-validator";

/**
 * Request bodies of /contracts (first layer: shape, openapi.yaml). ContractsService checks the
 * meaning again with the chassis' draftProblems (dates, penalty, legal cap) and the signer rules.
 */
export const CONTRACT_TYPES = [
  "GOODS_SUPPLY",
  "SERVICES",
  "SOFTWARE_IMPLEMENTATION",
  "MAINTENANCE",
] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];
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

const DECIMAL = /^\d{1,7}(?:[.,]\d{1,2})?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class SignerDto {
  @IsIn(["BUYER", "SUPPLIER"])
  party!: "BUYER" | "SUPPLIER";

  @IsString()
  @MaxLength(60)
  userId!: string;
}

/** Terms that are optional both on create (the template fills them) and on edit. */
class ContractTermsDto {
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
  @IsIn(CONTRACT_TYPES) type!: ContractType;
  @IsString() @IsNotEmpty() @MaxLength(60) supplierId!: string;
  @IsString() @Matches(DECIMAL) valueMillion!: string;
  @IsString() @Matches(ISO_DATE) startDate!: string;
  @IsString() @Matches(ISO_DATE) endDate!: string;
}

/** PATCH /contracts/{id}: any term, plus the version the caller read. */
export class UpdateContractDto extends ContractTermsDto {
  @IsInt() @Min(1) version!: number;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(250) title?: string;
  @IsOptional() @IsIn(CONTRACT_TYPES) type?: ContractType;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(60) supplierId?: string;
  @IsOptional() @IsString() @Matches(DECIMAL) valueMillion?: string;
  @IsOptional() @IsString() @Matches(ISO_DATE) startDate?: string;
  @IsOptional() @IsString() @Matches(ISO_DATE) endDate?: string;
}

export class ListContractsDto {
  @IsOptional() @IsIn(CONTRACT_STATES) status?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
