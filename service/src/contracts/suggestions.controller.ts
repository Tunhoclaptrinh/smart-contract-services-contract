import {
  Body,
  Controller,
  HttpCode,
  Post,
  Res,
  ServiceUnavailableException,
  UseFilters,
} from "@nestjs/common";
import { CurrentUser, RequirePermission, type Actor } from "@sc/nest-common";
import { CatalogService } from "../templates/catalog";
import { unprocessable } from "./errors";
import {
  checkSuggestions,
  proposeMilestones,
  readerAvailable,
  type TypeChoice,
} from "./milestone-reader";
import { MilestoneSuggestionsDto } from "./suggestions.dto";
import { ReaderBusy, ReaderQuota } from "./reader-limits";
import type { Response } from "express";
import { ReaderFailureFilter } from "./reader-failure.filter";

/** No key for a model (OpenAI or Claude): the drafter types the milestones. */
export const READER_UNAVAILABLE = "MILESTONE_READER_UNAVAILABLE";
export { READER_FAILED } from "./reader-failure.filter";
export { READER_BUSY } from "./reader-limits";

/**
 * POST /contracts/milestone-suggestions: the terms and payment milestones a model (OpenAI or
 * Claude) reads in a contract the company drafted itself: its type (when the drafter has not
 * picked one), supplier, value, period, penalty and payment terms, and milestones matched to the
 * milestone types of the type's rule set ("Mốc khác" when none fits), each with the sentence it
 * came from. Nothing is stored: the drafter
 * checks every suggestion and saves the milestones as usual (PUT /contracts/{id}/milestones).
 */
@Controller("contracts")
@UseFilters(ReaderFailureFilter)
export class SuggestionsController {
  /** Model calls per user (429 MILESTONE_READER_BUSY past the limit), per instance. */
  private readonly quota = new ReaderQuota();

  constructor(private readonly catalog: CatalogService) {}

  @Post("milestone-suggestions")
  @HttpCode(200)
  @RequirePermission("contracts:draft-write")
  async create(
    @CurrentUser() actor: Actor,
    @Body() body: MilestoneSuggestionsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!readerAvailable())
      throw new ServiceUnavailableException(READER_UNAVAILABLE);
    // The types the company may use: the shared ones and its own.
    const { contractTypes: active } = await this.catalog.listTypes(
      false,
      actor.organizationId,
    );
    const picked = body.type
      ? active.find((row) => row.code === body.type)
      : undefined;
    if (body.type && !picked) throw unprocessable({ type: "INVALID_OPTION" });
    // The milestone types of each rule set the reader may need: the picked type's, else every one.
    const sets = [
      ...new Set(
        (picked ? [picked] : active).map((row) => String(row.ruleSetId)),
      ),
    ];
    const [rows, documents] = await Promise.all([
      Promise.all(
        sets.map((id) =>
          this.catalog.milestoneTypes(id, false, actor.organizationId),
        ),
      ),
      this.catalog.evidenceByCode(),
    ]);
    const bySet = new Map(sets.map((id, at) => [id, rows[at]]));
    const allowed = (ruleSetId: unknown) =>
      (bySet.get(String(ruleSetId)) ?? []).map((row) => String(row.type));
    const types = new Map<string, TypeChoice>();
    for (const row of rows.flat()) {
      const type = String(row.type);
      const choice = types.get(type) ?? {
        type,
        name: String(row.name),
        description: String(row.description ?? ""),
        documents: (row.eventTypes as string[]).map(
          (code) => documents[code]?.name ?? code,
        ),
        ...(picked ? {} : { contractTypes: [] as string[] }),
      };
      types.set(type, choice);
    }
    if (!picked)
      for (const kind of active)
        for (const type of allowed(kind.ruleSetId))
          types.get(type)?.contractTypes?.push(String(kind.code));
    // Only a request that reaches the model counts against the user's calls.
    try {
      this.quota.take(actor.id);
    } catch (error) {
      if (error instanceof ReaderBusy)
        res.setHeader("Retry-After", String(error.retryAfter));
      throw error;
    }
    // A failure of the model call is the filter's business (502 MILESTONE_READER_FAILED).
    const proposal = await proposeMilestones({
      pages: body.pages,
      types: [...types.values()],
      contractTypes: active.map((row) => ({
        code: String(row.code),
        name: String(row.name),
        description: String(row.description ?? ""),
      })),
      groups: picked
        ? // The drafter's type types the milestones; the type read is only compared with it.
          [
            {
              contractTypes: active.map((row) => String(row.code)),
              types: allowed(picked.ruleSetId),
            },
          ]
        : // Each rule set with the types using it, so a milestone always fits the type read;
          // a contract no type fits may use any milestone type.
          [
            ...sets.map((id) => ({
              contractTypes: active
                .filter((row) => String(row.ruleSetId) === id)
                .map((row) => String(row.code)),
              types: allowed(id),
            })),
            { contractTypes: null, types: [...types.keys()] },
          ],
    });
    // The milestones are typed from the picked type's rule set, else from the type read.
    const read = active.find((row) => row.code === proposal.terms.contractType);
    const kind = picked ?? read;
    return checkSuggestions(proposal.milestones, {
      pages: body.pages,
      types: kind ? allowed(kind.ruleSetId) : [...types.keys()],
      startDate: body.startDate,
      endDate: body.endDate,
      model: proposal.model,
      terms: proposal.terms,
      valueVnd: body.valueVnd,
      contractTypes: active.map((row) => String(row.code)),
    });
  }
}
