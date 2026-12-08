import {
  Body,
  Controller,
  Delete,
  HttpCode,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  can,
  CurrentUser,
  RequirePermission,
  type Actor,
} from "@sc/nest-common";
import { CODES } from "../contracts/errors";
import { ListTemplatesDto } from "./dto";
import {
  CreateContractTypeDto,
  CreateEvidenceTypeDto,
  CreateMilestoneTypeDto,
  CreateWorkflowDto,
  ListEvidenceTypesDto,
  ListMilestoneTypesDto,
  UpdateContractTypeDto,
  UpdateEvidenceTypeDto,
  UpdateMilestoneTypeDto,
  UpdateWorkflowDto,
} from "./catalog.dto";
import { CatalogService } from "./catalog";

/**
 * /templates/contract-types, /templates/milestone-types, /templates/evidence-types and
 * /templates/workflows (openapi.yaml),
 * under /templates so the gateway's contract route covers them. Reading: any signed-in user.
 * Writing: the system administrator (`contract-templates:*` for contract types,
 * `milestone-templates:*` for milestone types and workflows).
 */
@Controller("templates")
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get("contract-types")
  listTypes(@CurrentUser() actor: Actor, @Query() query: ListTemplatesDto) {
    if (query.includeInactive && !can(actor.role, "contract-templates:update"))
      throw new ForbiddenException(CODES.FORBIDDEN);
    return this.catalog.listTypes(query.includeInactive, actor.organizationId);
  }

  @Post("contract-types")
  @RequirePermission("contract-templates:create")
  createType(@CurrentUser() actor: Actor, @Body() body: CreateContractTypeDto) {
    return this.catalog.createType(actor, body);
  }

  @Patch("contract-types/:code")
  @RequirePermission("contract-templates:update")
  updateType(
    @CurrentUser() actor: Actor,
    @Param("code") code: string,
    @Body() body: UpdateContractTypeDto,
  ) {
    return this.catalog.updateType(actor, code, body);
  }

  // Only a row made here that nothing uses is deleted (409 otherwise: retire it instead).
  @Delete("milestone-types/:id")
  @HttpCode(204)
  @RequirePermission("milestone-templates:delete")
  async removeMilestoneType(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
  ) {
    await this.catalog.remove("milestone-types", id, actor);
  }

  @Delete("evidence-types/:id")
  @HttpCode(204)
  @RequirePermission("milestone-templates:delete")
  async removeEvidenceType(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
  ) {
    await this.catalog.remove("evidence-types", id, actor);
  }

  @Delete("workflows/:id")
  @HttpCode(204)
  @RequirePermission("milestone-templates:delete")
  async removeWorkflow(@CurrentUser() actor: Actor, @Param("id") id: string) {
    await this.catalog.remove("workflows", id, actor);
  }

  // Who changed a catalogue row, when, and which fields: for whoever may edit that row.
  @Get("contract-types/:id/history")
  @RequirePermission("contract-templates:update")
  typeHistory(@CurrentUser() actor: Actor, @Param("id") id: string) {
    return this.catalog.history("contract-types", id, actor.organizationId);
  }

  @Get("milestone-types/:id/history")
  @RequirePermission("milestone-templates:update")
  milestoneTypeHistory(@CurrentUser() actor: Actor, @Param("id") id: string) {
    return this.catalog.history("milestone-types", id, actor.organizationId);
  }

  @Get("evidence-types/:id/history")
  @RequirePermission("milestone-templates:update")
  evidenceTypeHistory(@CurrentUser() actor: Actor, @Param("id") id: string) {
    return this.catalog.history("evidence-types", id, actor.organizationId);
  }

  @Get("workflows/:id/history")
  @RequirePermission("milestone-templates:update")
  workflowHistory(@CurrentUser() actor: Actor, @Param("id") id: string) {
    return this.catalog.history("workflows", id, actor.organizationId);
  }

  @Get("rule-sets")
  ruleSets(@CurrentUser() actor: Actor) {
    return this.catalog.ruleSetOptions(actor.organizationId);
  }

  @Get("milestone-types")
  listMilestoneTypes(
    @CurrentUser() actor: Actor,
    @Query() query: ListMilestoneTypesDto,
  ) {
    if (query.includeInactive && !can(actor.role, "milestone-templates:update"))
      throw new ForbiddenException(CODES.FORBIDDEN);
    return this.catalog.listMilestoneTypes(
      actor,
      query.ruleSetId,
      query.includeInactive,
    );
  }

  @Post("milestone-types")
  @RequirePermission("milestone-templates:create")
  createMilestoneType(
    @CurrentUser() actor: Actor,
    @Body() body: CreateMilestoneTypeDto,
  ) {
    return this.catalog.createMilestoneType(actor, body);
  }

  @Patch("milestone-types/:id")
  @RequirePermission("milestone-templates:update")
  updateMilestoneType(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
    @Body() body: UpdateMilestoneTypeDto,
  ) {
    return this.catalog.updateMilestoneType(actor, id, body);
  }

  @Get("evidence-types")
  listEvidenceTypes(
    @CurrentUser() actor: Actor,
    @Query() query: ListEvidenceTypesDto,
  ) {
    if (query.includeInactive && !can(actor.role, "milestone-templates:update"))
      throw new ForbiddenException(CODES.FORBIDDEN);
    return this.catalog.listEvidenceTypes(query.includeInactive);
  }

  @Post("evidence-types")
  @RequirePermission("milestone-templates:create")
  createEvidenceType(
    @CurrentUser() actor: Actor,
    @Body() body: CreateEvidenceTypeDto,
  ) {
    return this.catalog.createEvidenceType(actor, body);
  }

  @Patch("evidence-types/:type")
  @RequirePermission("milestone-templates:update")
  updateEvidenceType(
    @CurrentUser() actor: Actor,
    @Param("type") type: string,
    @Body() body: UpdateEvidenceTypeDto,
  ) {
    return this.catalog.updateEvidenceType(actor, type, body);
  }

  @Post("workflows")
  @RequirePermission("milestone-templates:create")
  createWorkflow(@CurrentUser() actor: Actor, @Body() body: CreateWorkflowDto) {
    return this.catalog.createWorkflow(actor, body);
  }

  @Patch("workflows/:id")
  @RequirePermission("milestone-templates:update")
  updateWorkflow(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
    @Body() body: UpdateWorkflowDto,
  ) {
    return this.catalog.updateWorkflow(actor, id, body);
  }
}
