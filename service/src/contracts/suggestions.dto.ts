import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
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
import { CONTRACT_TYPE_CODE } from "./dto";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// Keep JSON types: the global pipe otherwise turns numeric text into numbers.
const Raw = () => Transform(({ obj, key }) => obj[key], { toClassOnly: true });

export class PageTextDto {
  @IsInt() @Min(1) @Max(200) page!: number;
  @Raw() @IsString() @MaxLength(20000) text!: string;
}

/**
 * POST /contracts/milestone-suggestions: the text of the contract the drafter uploaded, read in
 * the browser, and what the draft says of its type, value and period. Without a type the reader
 * recognises it from the active contract types and types the milestones from that one's rule set.
 */
export class MilestoneSuggestionsDto {
  @IsOptional() @IsString() @Matches(CONTRACT_TYPE_CODE) type?: string;
  /** A positive amount: a share of nothing cannot be worked out (400, not a reader failure). */
  @IsOptional()
  @IsString()
  @Matches(VND_PATTERN)
  @Matches(/^[1-9]/)
  valueVnd?: string;
  @IsOptional() @IsString() @Matches(ISO_DATE) startDate?: string;
  @IsOptional() @IsString() @Matches(ISO_DATE) endDate?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => PageTextDto)
  pages!: PageTextDto[];
}
