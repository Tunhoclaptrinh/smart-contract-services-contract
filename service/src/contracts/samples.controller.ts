import { Body, Controller, Post, Res } from "@nestjs/common";
import { CurrentUser, RequirePermission, type Actor } from "@sc/nest-common";
import { CatalogService } from "../templates/catalog";
import { organizationName } from "./contracts.service";
import { renderSamplePdf, type SampleMilestone } from "./sample-document";
import { cutMilestones, type Stage } from "./schedule";
import { SampleDto } from "./samples.dto";

/** What the handler writes to: the bytes go out as they are, outside the JSON envelope. */
interface PdfResponse {
  status(code: number): void;
  setHeader(name: string, value: string): void;
  send(body: Buffer): void;
}

/**
 * POST /contracts/samples: the typeset sample of a draft as a PDF, for the preview beside the
 * drafting form (CodeCash `POST /contract-samples`). It renders what it is given, so an unfinished
 * draft shows placeholders; nothing is stored. Milestones come from the draft when it has them,
 * else they are cut from the type's milestone template as a new draft would be.
 */
@Controller("contracts")
export class SamplesController {
  constructor(private readonly catalog: CatalogService) {}

  @Post("samples")
  @RequirePermission("contracts:draft-write")
  async create(
    @CurrentUser() actor: Actor,
    @Body() body: SampleDto,
    @Res() res: PdfResponse,
  ) {
    const milestones: SampleMilestone[] =
      body.milestones ?? (await this.cut(body, actor.organizationId));
    const pdf = await renderSamplePdf({
      ...body,
      language: body.language ?? "vi",
      buyer: body.buyer ?? organizationName(actor),
      signers: body.signers ?? [],
      milestones,
      evidence: await this.catalog.evidenceByCode(),
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'inline; filename="sample.pdf"');
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    // 200 rather than Nest's 201 for POST: nothing is created.
    res.status(200);
    res.send(pdf);
  }

  /** The milestones a new draft of the type gets; none while the type, value or period is missing. */
  private async cut(
    body: SampleDto,
    organizationId: string,
  ): Promise<SampleMilestone[]> {
    if (!body.type) return [];
    const type = await this.catalog.type(body.type, organizationId);
    if (!type || type.active === false) return [];
    const workflow = await this.catalog
      .workflowFor(
        body.type,
        body.workflowId,
        undefined,
        undefined,
        organizationId,
      )
      .catch(() => undefined);
    if (!workflow) return [];
    const stages = workflow.stages as Stage[];
    if (
      !body.valueVnd ||
      !body.startDate ||
      !body.endDate ||
      body.endDate < body.startDate
    )
      return [...stages]
        .sort((a, b) => a.sequence - b.sequence)
        .map((stage) => ({ ...stage, plannedVnd: null, dueDate: null }));
    return cutMilestones(stages, body.valueVnd, body.startDate, body.endDate);
  }
}
