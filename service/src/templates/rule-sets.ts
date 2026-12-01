import type { RecordEntity } from "@sc/nest-common";

/** Rule identifiers from the Data Pack and the initial template release. */
export const TYPE_RULE_SETS: Record<
  string,
  { ruleSetId: string; ruleSetVersion: string }
> = {
  GOODS_SUPPLY: { ruleSetId: "R_GOODS_STD", ruleSetVersion: "1.0.0" },
  SERVICES: { ruleSetId: "R_SERVICE_STD", ruleSetVersion: "1.0.0" },
  SOFTWARE_IMPLEMENTATION: {
    ruleSetId: "R_SOFTWARE_STD",
    ruleSetVersion: "1.0.0",
  },
  MAINTENANCE: { ruleSetId: "R_MAINTENANCE_STD", ruleSetVersion: "1.0.0" },
};

export function configuredRuleSet(row: Record<string, unknown> | undefined) {
  if (
    typeof row?.ruleSetId !== "string" ||
    !/^[A-Za-z][A-Za-z0-9_-]{0,59}$/.test(row.ruleSetId) ||
    typeof row.ruleSetVersion !== "string" ||
    !row.ruleSetVersion.trim() ||
    row.ruleSetVersion !== row.ruleSetVersion.trim() ||
    row.ruleSetVersion.length > 60
  )
    return undefined;
  return { id: row.ruleSetId, version: row.ruleSetVersion };
}

/** Add missing metadata without replacing an administrator's configured rule release. */
export function upgradeTemplateRuleSet(row: RecordEntity): boolean {
  if (row.ruleSetId !== undefined || row.ruleSetVersion !== undefined)
    return false;
  const defaults = TYPE_RULE_SETS[String(row.contractType)];
  if (!defaults) return false;
  Object.assign(row, defaults);
  return true;
}
