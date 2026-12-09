import {
  ArrayMaxSize,
  MinLength,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  ValidateIf,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { Transform, Type } from "class-transformer";
import { APPROVAL_POLICIES } from "../contracts/dto";
import { STANDARD_FIELD_NAMES } from "../contracts/standards";
import { MAX_MILESTONES } from "../contracts/milestones";

/**
 * On an edit, a field left out is kept; one sent must hold a value. `@IsOptional()` lets `null`
 * through too, and `Object.assign` then wiped the field (a milestone type with no name and no
 * documents, which the administration could not even list).
 */
const SentNotNull = () => ValidateIf((_, value) => value !== undefined);

/** A contract type or milestone type code: upper case, digits and "_" ("GOODS_SUPPLY"). */
export const TYPE_CODE = /^[A-Z][A-Z0-9_]{1,39}$/;
/** A workflow id ("WF_GOODS_2STAGE"). */
const WORKFLOW_ID = /^[A-Z][A-Z0-9_]{1,59}$/;
const RULE_SET = /^[A-Za-z][A-Za-z0-9_-]{0,59}$/;
const RELEASE = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,59}$/;
/** A payment share with at most two decimals ("40", "12.50"). */
const PERCENT = /^\d{1,3}(?:[.,]\d{1,2})?$/;
const trim = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;
/** A name says something: three characters at least ("d" is not a name). */
const NAME_MIN = 3;
/**
 * What a contract type or milestone type is, in a sentence: people pick by it and the contract
 * reader matches contracts to it, so twenty characters and three words at least.
 */
const DESCRIPTION_MIN = 20;
const SENTENCE = /\S+\s+\S+\s+\S+/;

/** POST /templates/contract-types: the code is the id and never changes. */
export class CreateContractTypeDto {
  @Transform(trim) @IsString() @Matches(TYPE_CODE) code!: string;
  @Transform(trim)
  @IsString()
  @MinLength(NAME_MIN)
  @MaxLength(120)
  name!: string;
  @Transform(trim)
  @IsString()
  @MinLength(DESCRIPTION_MIN)
  @Matches(SENTENCE)
  @MaxLength(1000)
  description!: string;
  /** The rule set of decision (TV5) the type's milestones are scored by. */
  @IsString() @Matches(RULE_SET) ruleSetId!: string;
  /** Required only for a rule set no type or workflow uses yet. */
  @IsOptional() @IsString() @Matches(RELEASE) ruleSetVersion?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

/** PATCH /templates/contract-types/{code}: any field, plus the version the caller read. */
export class UpdateContractTypeDto {
  @SentNotNull()
  @Transform(trim)
  @IsString()
  @MinLength(NAME_MIN)
  @MaxLength(120)
  name?: string;
  @SentNotNull()
  @Transform(trim)
  @IsString()
  @MinLength(DESCRIPTION_MIN)
  @Matches(SENTENCE)
  @MaxLength(1000)
  description?: string;
  @SentNotNull() @IsString() @Matches(RULE_SET) ruleSetId?: string;
  @SentNotNull() @IsString() @Matches(RELEASE) ruleSetVersion?: string;
  /** The workflow a new draft of the type starts from. */
  @SentNotNull() @IsString() @Matches(WORKFLOW_ID) defaultWorkflowId?: string;
  @SentNotNull() @IsBoolean() active?: boolean;
  @IsInt() @Min(1) version!: number;
}

/**
 * POST /templates/milestone-types: a milestone type of a rule set, with what a stage of it starts
 * with. Its code is a scope of the rule set in decision (TV5), which must have rules for it.
 */
export class CreateMilestoneTypeDto {
  @Transform(trim) @IsString() @Matches(TYPE_CODE) type!: string;
  @IsString() @Matches(RULE_SET) ruleSetId!: string;
  @Transform(trim)
  @IsString()
  @MinLength(NAME_MIN)
  @MaxLength(120)
  name!: string;
  @Transform(trim)
  @IsString()
  @MinLength(DESCRIPTION_MIN)
  @Matches(SENTENCE)
  @MaxLength(1000)
  description!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @IsString({ each: true })
  eventTypes!: string[];
  @IsBoolean() latePenalty!: boolean;
  /** Suggested days from the contract start; also orders the types as a contract runs. */
  @IsInt() @Min(0) @Max(3650) offsetDays!: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

/**
 * POST /templates/evidence-types: a business document milestones may require, and the party that
 * submits it (BR-A06). Its code is what decision (TV5) and execution (TV3) read in the package.
 */
export class CreateEvidenceTypeDto {
  @Transform(trim) @IsString() @Matches(TYPE_CODE) type!: string;
  @Transform(trim)
  @IsString()
  @MinLength(NAME_MIN)
  @MaxLength(120)
  name!: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsIn(["BUYER", "SUPPLIER"]) side!: "BUYER" | "SUPPLIER";
  @IsOptional() @IsBoolean() active?: boolean;
}

/** PATCH /templates/evidence-types/{type}: the code and the party never change. */
export class UpdateEvidenceTypeDto {
  @SentNotNull()
  @Transform(trim)
  @IsString()
  @MinLength(NAME_MIN)
  @MaxLength(120)
  name?: string;
  @SentNotNull() @IsString() @MaxLength(1000) description?: string;
  @SentNotNull() @IsBoolean() active?: boolean;
  @IsInt() @Min(1) version!: number;
}

/** GET /templates/evidence-types. */
export class ListEvidenceTypesDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === "true")
  @IsBoolean()
  includeInactive?: boolean;
}

/** PATCH /templates/milestone-types/{id}: its code and rule set never change. */
export class UpdateMilestoneTypeDto {
  @SentNotNull()
  @Transform(trim)
  @IsString()
  @MinLength(NAME_MIN)
  @MaxLength(120)
  name?: string;
  @SentNotNull()
  @Transform(trim)
  @IsString()
  @MinLength(DESCRIPTION_MIN)
  @Matches(SENTENCE)
  @MaxLength(1000)
  description?: string;
  @SentNotNull()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @IsString({ each: true })
  eventTypes?: string[];
  @SentNotNull() @IsBoolean() latePenalty?: boolean;
  @SentNotNull() @IsInt() @Min(0) @Max(3650) offsetDays?: number;
  @SentNotNull() @IsBoolean() active?: boolean;
  @IsInt() @Min(1) version!: number;
}

/** GET /templates/milestone-types. */
export class ListMilestoneTypesDto {
  @IsOptional() @IsString() @Matches(RULE_SET) ruleSetId?: string;
  @IsOptional()
  @Transform(({ value }) => value === true || value === "true")
  @IsBoolean()
  includeInactive?: boolean;
}

/** One stage of a workflow: becomes one milestone of a draft cut from it. */
export class StageDto {
  @IsInt() @Min(1) @Max(MAX_MILESTONES) sequence!: number;
  @IsString() @Matches(TYPE_CODE) type!: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(250) name!: string;
  @IsString() @Matches(PERCENT) paymentPercent!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  eventTypes!: string[];
  @IsBoolean() latePenalty!: boolean;
  /** Days from the contract start to the stage's due date. */
  @IsInt() @Min(0) @Max(3650) offsetDays!: number;
  @IsOptional() @IsIn(["CONTRACT", "NONE"]) approval?: "CONTRACT" | "NONE";
}

/** POST /templates/workflows: a milestone template of an active type. */
export class CreateWorkflowDto {
  @Transform(trim) @IsString() @Matches(WORKFLOW_ID) id!: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(250) name!: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsString() @Matches(TYPE_CODE) contractType!: string;
  @IsArray()
  @ArrayMinSize(1)
  // A draft holds at most this many milestones, so a workflow cuts no more stages.
  @ArrayMaxSize(MAX_MILESTONES)
  @ValidateNested({ each: true })
  @Type(() => StageDto)
  stages!: StageDto[];
  @IsOptional() @IsBoolean() active?: boolean;
  /** The shared workflow a company copied this one from, to adapt it as its own. */
  @IsOptional() @IsString() @Matches(WORKFLOW_ID) copiedFrom?: string;
}

/** PATCH /templates/workflows/{id}: its type and rule set never change. */
export class UpdateWorkflowDto {
  @SentNotNull()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(250)
  name?: string;
  @SentNotNull() @IsString() @MaxLength(1000) description?: string;
  @SentNotNull()
  @IsArray()
  @ArrayMinSize(1)
  // A draft holds at most this many milestones, so a workflow cuts no more stages.
  @ArrayMaxSize(MAX_MILESTONES)
  @ValidateNested({ each: true })
  @Type(() => StageDto)
  stages?: StageDto[];
  @SentNotNull() @IsBoolean() active?: boolean;
  @IsInt() @Min(1) version!: number;
}

/** One approval tier: above this value (whole VND, "0": every contract) these policies only. */
export class ApprovalTierDto {
  @IsString() @Matches(/^(0|[1-9]\d{0,12})$/) aboveVnd!: string;
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(APPROVAL_POLICIES, { each: true })
  policies!: (typeof APPROVAL_POLICIES)[number][];
}

/** PUT /templates/approval-tiers: the whole list replaces the tiers. */
export class SetApprovalTiersDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => ApprovalTierDto)
  tiers!: ApprovalTierDto[];
  /** The version read; 0 when the company had none of its own and is setting it now. */
  @IsInt() @Min(0) version!: number;
}

/** One position of the playbook: a percent with up to two decimals, or whole days. */
export class TermStandardDto {
  @IsIn(STANDARD_FIELD_NAMES) field!: (typeof STANDARD_FIELD_NAMES)[number];
  @IsString() @Matches(/^\d{1,5}(?:\.\d{1,2})?$/) standard!: string;
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,5}(?:\.\d{1,2})?$/)
  fallback?: string | null;
  /** Guidance shown to the drafter beside the term. */
  @IsOptional() @IsString() @MaxLength(300) note?: string | null;
}

/** PUT /templates/term-standards: the whole playbook; a term left out is not compared. */
export class SetTermStandardsDto {
  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => TermStandardDto)
  standards!: TermStandardDto[];
  /** The version read; 0 when the company had none of its own and is setting it now. */
  @IsInt() @Min(0) version!: number;
}
