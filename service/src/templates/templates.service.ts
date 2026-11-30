import { Injectable } from "@nestjs/common";
import { Repository, type Actor, type RecordEntity } from "@sc/nest-common";
import {
  CONTRACT_TEMPLATES,
  MILESTONE_TEMPLATES,
  PLATFORM_ORG,
  contractTemplateSeeds,
  workflowSeeds,
} from "./seed";
import { upgradeTemplateMoney } from "../contracts/money";

/** Rows the caller may use: the shared seed rows and the caller's own company copies (N2). */
const visibleTo = (actor: Actor) => (row: RecordEntity) =>
  row.organizationId === PLATFORM_ORG ||
  row.organizationId === actor.organizationId;

const byId = (a: RecordEntity, b: RecordEntity) =>
  String(a.id).localeCompare(String(b.id));

@Injectable()
export class TemplatesService {
  constructor(private readonly repo: Repository) {}

  /**
   * Writes the seed templates once. A collection that already has rows is left alone, so a
   * template an administrator deleted or edited is never brought back or overwritten.
   */
  async seed() {
    const now = new Date().toISOString();
    const stamp = { version: 1, createdAt: now, updatedAt: now };
    const templates = await this.repo.list(CONTRACT_TEMPLATES);
    // Seeded once; templates written before money was whole VND move to it.
    if (
      !templates.length ||
      templates.some((row) => upgradeTemplateMoney(structuredClone(row)))
    )
      await this.repo.mutate(CONTRACT_TEMPLATES, (items) => {
        if (!items.length)
          for (const template of contractTemplateSeeds())
            items.push({ ...template, ...stamp });
        items.forEach(upgradeTemplateMoney);
      });
    await this.repo.mutate(MILESTONE_TEMPLATES, (items) => {
      if (items.length) return;
      for (const workflow of workflowSeeds())
        items.push({
          ...workflow,
          organizationId: PLATFORM_ORG,
          copiedFrom: null,
          origin: "SEED",
          ...stamp,
        });
    });
  }

  /** An active contract template the caller may draft from, or undefined. */
  async activeTemplate(actor: Actor, id: string) {
    return (await this.repo.list(CONTRACT_TEMPLATES)).find(
      (row) => row.id === id && row.active === true && visibleTo(actor)(row),
    );
  }

  /** The shared (OPS) milestone workflow of a contract type, or undefined. */
  async standardWorkflow(contractType: string) {
    return (await this.repo.list(MILESTONE_TEMPLATES)).find(
      (row) =>
        row.contractType === contractType &&
        row.organizationId === PLATFORM_ORG,
    );
  }

  /** Active contract templates and the milestone workflows the caller may draft with. */
  async list(actor: Actor) {
    const [templates, workflows] = await Promise.all([
      this.repo.list(CONTRACT_TEMPLATES),
      this.repo.list(MILESTONE_TEMPLATES),
    ]);
    return {
      contractTemplates: templates
        .filter((row) => row.active === true && visibleTo(actor)(row))
        .map((row) => ({
          id: row.id,
          version: row.version,
          name: row.name,
          description: row.description ?? "",
          signerRoles: row.signerRoles,
          contractType: row.contractType,
          approvalPolicy: row.approvalPolicy,
          valueVnd: row.valueVnd,
          graceDays: row.graceDays,
          penaltyRatePct: row.penaltyRatePct,
          maxPenaltyPct: row.maxPenaltyPct,
          documentBody: row.documentBody ?? "",
          active: row.active,
        })),
      workflows: workflows
        .filter(visibleTo(actor))
        .sort(byId)
        .map((row) => ({
          id: row.id,
          contractType: row.contractType,
          organizationId: row.organizationId,
          copiedFrom: row.copiedFrom ?? null,
          stages: row.stages,
        })),
    };
  }
}
