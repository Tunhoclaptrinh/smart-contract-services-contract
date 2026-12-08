/**
 * The texts of CodeCash's contract sample (`apps/engine/sample_contract.py`), copied with money in
 * whole VND (`assets/sample/sample-{vi,en}.json`): the names CodeCash gives each Data Pack
 * milestone type and business document, which the catalogue seeds its rows with.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ASSETS = join(__dirname, "../../assets");

interface Labels {
  milestoneTypes: Record<string, string>;
  eventTypes: Record<string, string>;
}

const labelCache = new Map<string, Labels>();
const labelsOf = (language: string): Labels => {
  if (!labelCache.has(language))
    labelCache.set(
      language,
      JSON.parse(
        readFileSync(join(ASSETS, `sample/sample-${language}.json`), "utf8"),
      ) as Labels,
    );
  return structuredClone(labelCache.get(language)!);
};

/** The names CodeCash gives each Data Pack milestone type ("SIGNING" → "Ký hợp đồng"). */
export const milestoneTypeNames = (language: "vi" | "en" = "vi") =>
  labelsOf(language).milestoneTypes;

/** The names CodeCash gives each business document ("ACCEPTANCE" → "Biên bản nghiệm thu"). */
export const evidenceTypeNames = (language: "vi" | "en" = "vi") =>
  labelsOf(language).eventTypes;
