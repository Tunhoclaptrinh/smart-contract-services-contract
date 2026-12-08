import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { VND_PATTERN } from "@sc/nest-common";
import { CONTRACT_TYPE_CODE, WORKFLOW_ID } from "./dto";

const DECIMAL = /^\d{1,7}(?:[.,]\d{1,2})?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Keep JSON types: the global pipe otherwise turns numeric names into strings.
const Raw = () => Transform(({ obj, key }) => obj[key], { toClassOnly: true });

export class SampleSignerDto {
  @IsIn(["BUYER", "SUPPLIER"]) party!: "BUYER" | "SUPPLIER";
  @Raw() @IsString() @MaxLength(120) name!: string;
}

export class SampleMilestoneDto {
  @IsInt() @Min(1) @Max(50) sequence!: number;
  @IsString() @MaxLength(60) type!: string;
  @Raw() @IsString() @MaxLength(120) name!: string;
  @IsString() @Matches(DECIMAL) paymentPercent!: string;
  @IsOptional() @IsString() @Matches(VND_PATTERN) plannedVnd?: string | null;
  @IsOptional() @IsString() @Matches(ISO_DATE) dueDate?: string | null;
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) eventTypes!: string[];
  @IsOptional() @IsBoolean() latePenalty?: boolean | null;
  @IsOptional() @IsIn(["CONTRACT", "NONE"]) approval?: string;
  @IsOptional() @Raw() @IsString() @MaxLength(500) evidenceNote?: string;
}

/**
 * POST /contracts/samples: what the drafting form holds so far. Every field is optional, as the
 * preview follows an unfinished draft; a field that is there must have its usual shape.
 */
export class SampleDto {
  @IsOptional() @IsIn(["vi", "en"]) language?: "vi" | "en";
  @IsOptional() @IsString() @MaxLength(60) code?: string;
  @IsOptional() @Raw() @IsString() @MaxLength(250) title?: string;
  @IsOptional() @IsString() @Matches(CONTRACT_TYPE_CODE) type?: string;
  @IsOptional() @IsString() @Matches(WORKFLOW_ID) workflowId?: string;
  @IsOptional() @Raw() @IsString() @MaxLength(250) buyer?: string;
  @IsOptional() @Raw() @IsString() @MaxLength(250) supplier?: string;
  @IsOptional() @IsString() @Matches(VND_PATTERN) valueVnd?: string;
  @IsOptional() @IsString() @Matches(ISO_DATE) startDate?: string;
  @IsOptional() @IsString() @Matches(ISO_DATE) endDate?: string;
  @IsOptional() @IsInt() @Min(0) @Max(60) graceDays?: number;
  @IsOptional() @IsString() @Matches(DECIMAL) penaltyRatePct?: string;
  @IsOptional() @IsString() @Matches(DECIMAL) maxPenaltyPct?: string;
  @IsOptional() @IsString() @MaxLength(40) approvalPolicy?: string;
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
  @Type(() => SampleSignerDto)
  signers?: SampleSignerDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SampleMilestoneDto)
  milestones?: SampleMilestoneDto[];
}
