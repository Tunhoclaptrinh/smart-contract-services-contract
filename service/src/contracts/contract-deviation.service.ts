import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { BaseService, Repository, type Actor } from "@sc/nest-common";
import {
  CONTRACT_DRAFTS,
  ContractsService,
  partyOf,
} from "./contracts.service";
import { stored } from "./draft-rules";
import { CODES, unprocessable } from "./errors";
import { unacceptable, type DeviationReview } from "./standards";
import { canTransition } from "./transitions";

/**
 * Who approves a deviation from the playbook: the legal reviewer, or the controller who handles
 * exceptions (SoD-1); both on the buyer's side, members of the draft and not its drafter.
 */
const DEVIATION_APPROVERS: string[] = ["LEGAL_REVIEWER", "ADMIN_AUDITOR"];

/**
 * Approving or rejecting a draft's deviation from the buyer's playbook (POST
 * /contracts/{id}/deviation-review): a decision on the unacceptable terms as they stand, kept on
 * the draft. Sending to signing checks that a current approval exists (ContractsService).
 */
@Injectable()
export class ContractDeviationService {
  constructor(
    private readonly repo: Repository,
    private readonly base: BaseService,
    private readonly contracts: ContractsService,
  ) {}

  /**
   * POST /contracts/{id}/deviation-review: a legal reviewer (or the controller, who handles
   * exceptions under SoD-1) of the buyer approves the terms beyond the company's fallback, so the
   * draft may go to signature, or rejects them with a reason for the drafter (Ironclad: a playbook
   * deviation routes to legal). Not the draft's own drafter (segregation of duties); a term changed
   * afterwards needs a new decision. Every decision is kept for the contract's history.
   */
  async review(
    actor: Actor,
    id: string,
    input: { version: number; decision: "APPROVE" | "REJECT"; note?: string },
  ) {
    const current = await this.contracts.visible(actor, id);
    if (
      partyOf(actor, current) !== "BUYER" ||
      !DEVIATION_APPROVERS.includes(actor.role)
    )
      throw new ForbiddenException(CODES.FORBIDDEN);
    if (current.createdBy === actor.id)
      throw new ForbiddenException(CODES.DEVIATION_SELF_APPROVAL);
    if (!canTransition(String(current.state), "SEND_TO_SIGN"))
      throw new ConflictException(CODES.INVALID_TRANSITION);
    if (current.version !== input.version)
      throw new ConflictException(CODES.VERSION_CONFLICT);
    const note = input.note?.trim() || null;
    if (input.decision === "REJECT" && !note)
      throw unprocessable({ note: CODES.REASON_REQUIRED });
    const terms = unacceptable(await this.contracts.playbook(current)).map(
      ({ field, actual }) => ({ field, actual }),
    );
    if (!terms.length) throw new ConflictException(CODES.NO_DEVIATION);
    const review: DeviationReview = {
      decision: input.decision === "APPROVE" ? "APPROVED" : "REJECTED",
      userId: actor.id,
      name: actor.displayName,
      role: actor.role,
      at: new Date().toISOString(),
      note,
      terms,
    };
    await this.repo.transact(
      [CONTRACT_DRAFTS],
      (tables) => {
        const row = stored(tables[CONTRACT_DRAFTS], id);
        if (!row || row.version !== input.version)
          throw new ConflictException(CODES.VERSION_CONFLICT);
        Object.assign(row, {
          deviationReviews: [
            ...((row.deviationReviews ?? []) as DeviationReview[]),
            review,
          ],
          version: row.version + 1,
          updatedAt: review.at,
        });
        return row;
      },
      (row) => [
        this.base.auditRecord(
          `${review.decision === "APPROVED" ? "APPROVE" : "REJECT"}_DEVIATION`,
          CONTRACT_DRAFTS,
          row.id,
          actor,
        ),
      ],
    );
    return this.contracts.get(actor, id);
  }
}
