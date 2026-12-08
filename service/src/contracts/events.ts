/**
 * Events contract publishes (packages/contracts/events.json), written to the outbox in the same
 * transaction as the transition that causes them, so a crash never loses one (chassis outbox.ts).
 */
import type { Member } from "./members";
import { newEvent, type Actor, type RecordEntity } from "@sc/nest-common";

export const CONTRACT_EVENTS = {
  /** SUBMIT_REVIEW: the supplier (`partyId`) is asked to review the terms. */
  REVIEW_REQUESTED: "contract.review_requested",
  /**
   * The terms are ready to sign: both parties confirmed the same version (BR-A08), or the drafter
   * sent the draft straight to signing (SEND_TO_SIGN); signing (TV3) may open a session.
   */
  AGREED: "contract.agreed",
} as const;

/**
 * The events of a step that moved `row` from state `from`. A step that stays in its state (a
 * first CONFIRM) or comes back to AGREED (UNLOCK, a compensation) publishes nothing.
 */
export function transitionEvents(
  row: RecordEntity,
  from: string,
  actor: Actor,
) {
  const to = String(row.state);
  if (to === from) return [];
  const subject = { resource: "contract-drafts", id: row.id };
  const organizationId = String(row.organizationId);
  if (to === "IN_REVIEW")
    return [
      newEvent({
        type: CONTRACT_EVENTS.REVIEW_REQUESTED,
        source: "contract",
        subject,
        organizationId,
        actor,
        data: {
          contractId: row.id,
          partyId: String(row.supplierId),
          recipientIds: recipients(row, actor, true),
        },
      }),
    ];
  // Agreed by both confirmations or sent straight to signing; UNLOCK (from SIGNING) is no news.
  if (to === "AGREED" && from !== "SIGNING")
    return [
      newEvent({
        type: CONTRACT_EVENTS.AGREED,
        source: "contract",
        subject,
        organizationId,
        actor,
        data: { contractId: row.id, recipientIds: recipients(row, actor) },
      }),
    ];
  return [];
}

/** Recipients come from stored membership, never from a request body. */
function recipients(row: RecordEntity, actor: Actor, supplierOnly = false) {
  return [
    ...new Set(
      ((row.members ?? []) as Member[])
        .filter((member) =>
          supplierOnly
            ? member.party === "SUPPLIER"
            : member.userId !== actor.id,
        )
        .map((member) => member.userId)
        .filter(Boolean),
    ),
  ];
}
