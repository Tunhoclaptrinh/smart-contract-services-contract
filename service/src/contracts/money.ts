/**
 * Money of contracts: a string of whole VND ("1000000000"), computed with the shared money helpers
 * (BigInt), never a float (D3, `packages/contracts/schemas/money-vnd.v1.json`).
 */
import {
  addVnd,
  millionToVnd,
  multiplyVndByPercent,
  subtractVnd,
  type RecordEntity,
} from "@sc/nest-common";

/**
 * The amount of each share of a value: every share rounded down, the last one taking the
 * remainder, so the amounts always total the value (BR-A03).
 */
export function splitVnd(valueVnd: string, percents: string[]): string[] {
  let allocated = "0";
  return percents.map((percent, index) => {
    const share =
      index === percents.length - 1
        ? subtractVnd(valueVnd, allocated)
        : multiplyVndByPercent(valueVnd, percent, "floor");
    allocated = addVnd(allocated, share);
    return share;
  });
}

/**
 * Moves an amount stored in million VND (`"1000.00"`) to whole VND under its new key. Returns
 * whether the row changed. A row already in VND only loses the old key; an amount that is not a
 * million-VND decimal is left as it is, so one bad row never stops the service.
 */
function upgradeKey(row: Record<string, unknown>, from: string, to: string) {
  if (!(from in row)) return false;
  if (row[to] === undefined) {
    try {
      row[to] = millionToVnd(row[from]);
    } catch {
      return false;
    }
  }
  delete row[from];
  return true;
}

/** A contract draft stored before money was whole VND, with its milestones. */
export function upgradeContractMoney(row: RecordEntity): boolean {
  const milestones = (row.milestones ?? []) as Record<string, unknown>[];
  const changed = milestones.map((item) =>
    upgradeKey(item, "valueMillion", "plannedVnd"),
  );
  return upgradeKey(row, "valueMillion", "valueVnd") || changed.some(Boolean);
}

/** A contract template stored before money was whole VND. */
export const upgradeTemplateMoney = (row: RecordEntity) =>
  upgradeKey(row, "valueMillion", "valueVnd");
