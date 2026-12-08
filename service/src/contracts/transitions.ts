/**
 * The contract state machine (PHAN_TICH_THIET_KE.md §5.1, BR-A02), written once so the web can
 * hide the buttons and the service can refuse the same moves with 409 INVALID_TRANSITION.
 * State codes follow the dictionary of NGHIEP_VU.md §14.
 */

export const STATES = [
  "DRAFT",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "AGREED",
  "SIGNING",
  "ACTIVE",
  "CANCELLED",
] as const;
export type State = (typeof STATES)[number];

export const ACTIONS = [
  "SEND_TO_SIGN",
  "REOPEN",
  "SUBMIT_REVIEW",
  "REQUEST_CHANGES",
  "CONFIRM",
  "CANCEL",
  "LOCK",
  "UNLOCK",
  "ACTIVATE",
] as const;
export type Action = (typeof ACTIONS)[number];

/**
 * Who may take an action: the buyer's members, the supplier's members, any member, or the signing
 * service acting for a signer (it forwards the signer's token, so a member too).
 */
export type Actor = "BUYER" | "SUPPLIER" | "MEMBER" | "SIGNING";

interface Move {
  from: readonly State[];
  /** The state reached; CONFIRM stays in IN_REVIEW until both parties confirmed (BR-A08). */
  to: State;
  by: Actor;
}

export const TRANSITIONS: Record<Action, Move> = {
  /**
   * As CodeCash: the drafter sends a finished draft straight to signing, with no review round;
   * the supplier signs or refuses at their turn (signing's step rejection).
   */
  SEND_TO_SIGN: {
    from: ["DRAFT", "CHANGES_REQUESTED"],
    to: "AGREED",
    by: "BUYER",
  },
  /** Back to a draft before any signing session holds it, as CodeCash's cancelled signing. */
  REOPEN: { from: ["AGREED"], to: "DRAFT", by: "BUYER" },
  SUBMIT_REVIEW: {
    from: ["DRAFT", "CHANGES_REQUESTED"],
    to: "IN_REVIEW",
    by: "BUYER",
  },
  REQUEST_CHANGES: {
    from: ["IN_REVIEW"],
    to: "CHANGES_REQUESTED",
    by: "SUPPLIER",
  },
  CONFIRM: { from: ["IN_REVIEW"], to: "AGREED", by: "MEMBER" },
  CANCEL: {
    from: ["DRAFT", "IN_REVIEW", "CHANGES_REQUESTED", "AGREED"],
    to: "CANCELLED",
    by: "BUYER",
  },
  LOCK: { from: ["AGREED"], to: "SIGNING", by: "SIGNING" },
  UNLOCK: { from: ["SIGNING"], to: "AGREED", by: "SIGNING" },
  ACTIVATE: { from: ["SIGNING"], to: "ACTIVE", by: "SIGNING" },
};

/** Whether `action` may be taken from `state` (BR-A02). */
export function canTransition(state: string, action: string): boolean {
  const move = TRANSITIONS[action as Action];
  return !!move && move.from.includes(state as State);
}

/** The actions open from a state, for the web's buttons. */
export function actionsFrom(state: string): Action[] {
  return ACTIONS.filter((action) => canTransition(state, action));
}
