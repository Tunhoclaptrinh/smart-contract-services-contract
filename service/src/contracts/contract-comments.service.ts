import { randomUUID } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import {
  BaseService,
  Repository,
  type Actor,
  type RecordEntity,
} from "@sc/nest-common";
import { ContractsService, partyOf } from "./contracts.service";
import type { CommentDto } from "./dto";
import { CODES } from "./errors";

/** The parties' thread on a contract (one table, comments never edited or removed). */
export const COMMENTS = "comments";
/** States in which the parties still discuss the terms; from AGREED on the thread is closed. */
const COMMENTABLE = new Set(["DRAFT", "IN_REVIEW", "CHANGES_REQUESTED"]);

/**
 * The comment thread between buyer and supplier while the terms are discussed. Who may read it is
 * who may see the contract (ContractsService.visible); only a member of either party writes.
 */
@Injectable()
export class ContractCommentsService {
  constructor(
    private readonly repo: Repository,
    private readonly base: BaseService,
    private readonly contracts: ContractsService,
  ) {}

  /** GET /contracts/{id}/comments: the thread, oldest first, for whoever sees the contract. */
  async comments(actor: Actor, id: string) {
    await this.contracts.visible(actor, id);
    return (await this.repo.list(COMMENTS))
      .filter((row) => row.contractId === id)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .map((row) => this.commentView(row));
  }

  /**
   * POST /contracts/{id}/comments: a member adds to the thread while the terms are discussed
   * (409 CONTRACT_LOCKED from AGREED on, or once cancelled). Comments are never edited or removed.
   */
  async comment(actor: Actor, id: string, input: CommentDto) {
    const contract = await this.contracts.visible(actor, id);
    if (!COMMENTABLE.has(String(contract.state)))
      throw new ConflictException(CODES.LOCKED);
    const party = partyOf(actor, contract);
    if (!party) throw new ForbiddenException(CODES.FORBIDDEN);

    const now = new Date().toISOString();
    const record: RecordEntity = {
      id: randomUUID(),
      version: 1,
      createdAt: now,
      updatedAt: now,
      organizationId: actor.organizationId,
      contractId: id,
      userId: actor.id,
      party,
      text: input.text.trim(),
    };
    await this.repo.transact(
      [COMMENTS],
      (tables) => {
        tables[COMMENTS].push(record);
        return record;
      },
      () => [this.base.auditRecord("CREATE", COMMENTS, record.id, actor)],
    );
    return this.commentView(record);
  }

  private commentView(row: RecordEntity) {
    return {
      id: row.id,
      contractId: row.contractId,
      userId: row.userId,
      party: row.party,
      text: row.text,
      createdAt: row.createdAt,
    };
  }
}
