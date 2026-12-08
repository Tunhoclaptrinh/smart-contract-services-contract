import { ConflictException } from "@nestjs/common";
import type { Actor, RecordEntity, Repository } from "@sc/nest-common";
import { randomUUID } from "node:crypto";

/**
 * The audit entry of an administrator's write to a template or catalogue row. Passed to
 * `Repository.mutate`, it makes the sealed log keep each field changed, before and after (a write
 * without one is logged as SYSTEM_WRITE with a digest only), so the row's history can be read.
 * Same shape as BaseService.auditRecord, which this service's catalogue does not inject.
 */
export const adminEntry = (
  action: "CREATE" | "UPDATE" | "DELETE",
  resource: string,
  recordId: string,
  actor: Actor,
): RecordEntity => {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    version: 1,
    createdAt: now,
    updatedAt: now,
    organizationId: actor.organizationId,
    action,
    resource,
    recordId,
    actorId: actor.id,
    actorName: actor.displayName,
    actorRole: actor.role,
  };
};

/** One field of a change: its value before and after (null when it had none). */
export interface FieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

/** One write to a row, as its history shows it. */
export interface HistoryEntry {
  at: string;
  action: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  /** The fields changed; null for a write logged before fields were kept (digest only). */
  changes: FieldChange[] | null;
}

/** Fields of bookkeeping, not of the row's content. */
const BOOKKEEPING = new Set(["updatedBy", "createdBy", "origin"]);

/**
 * The writes to one row of `resource`, newest first, read from this service's sealed log: who,
 * when, and the fields each changed.
 */
export async function historyOf(
  repo: Repository,
  resource: string,
  recordId: string,
): Promise<{ entries: HistoryEntry[] }> {
  const entries = (await repo.list("audit"))
    .filter(
      (entry) =>
        entry.resource === resource &&
        entry.recordId === recordId &&
        (entry.outcome ?? "SUCCESS") === "SUCCESS",
    )
    .map((entry): HistoryEntry => {
      const changes = Array.isArray(entry.changes)
        ? (entry.changes as RecordEntity[]).find(
            (change) =>
              change.resource === resource && change.recordId === recordId,
          )
        : undefined;
      const fields = (changes?.fields ?? {}) as Record<
        string,
        { before: unknown; after: unknown }
      >;
      return {
        at: String(entry.createdAt),
        action: String(entry.action),
        actorId: String(entry.actorId ?? ""),
        actorName: String(entry.actorName ?? entry.actorId ?? ""),
        actorRole: String(entry.actorRole ?? ""),
        changes: changes
          ? Object.entries(fields)
              .filter(([field]) => !BOOKKEEPING.has(field))
              .map(([field, { before, after }]) => ({ field, before, after }))
          : null,
      };
    })
    .reverse();
  return { entries };
}

/** The drafts collection (contracts.service), named here so the catalogue does not import it. */
export const DRAFTS = "contract-drafts";

/**
 * Refuses to delete a row the system or a contract relies on: a seed row (the Data Pack's, put
 * back at start) is 409 SEED_NOT_DELETABLE, a row still used 409 STILL_IN_USE. Either may be
 * retired instead; only a row nothing ever used (made by mistake) is deleted.
 */
export function assertDeletable(row: RecordEntity, used: boolean) {
  if ((row.origin ?? "SEED") === "SEED")
    throw new ConflictException("SEED_NOT_DELETABLE");
  if (used) throw new ConflictException("STILL_IN_USE");
}
