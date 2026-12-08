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
  Put,
  Query,
} from "@nestjs/common";
import {
  can,
  CurrentUser,
  RequirePermission,
  type Actor,
} from "@sc/nest-common";
import { CODES } from "../contracts/errors";
import {
  CreateTemplateDto,
  ListTemplatesDto,
  SetTemplateHiddenDto,
  UpdateTemplateDto,
} from "./dto";
import { SetApprovalTiersDto, SetTermStandardsDto } from "./catalog.dto";
import { TemplatesService } from "./templates.service";

/**
 * /templates (openapi.yaml). Reading: any signed-in user (the token is checked by the global
 * JwtAuthGuard, 401 AUTHENTICATION_REQUIRED without one). Writing: the system administrator
 * (`contract-templates:create`, `contract-templates:update`, permissions.json).
 */
@Controller("templates")
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  list(@CurrentUser() actor: Actor, @Query() query: ListTemplatesDto) {
    // Retired templates are the administration's business only.
    if (query.includeInactive && !can(actor.role, "contract-templates:update"))
      throw new ForbiddenException(CODES.FORBIDDEN);
    return this.templates.list(actor, query.includeInactive);
  }

  @Post()
  @RequirePermission("contract-templates:create")
  create(@CurrentUser() actor: Actor, @Body() body: CreateTemplateDto) {
    return this.templates.create(actor, body);
  }

  // A company's settings, read by its drafting and set by its administrator (ORG_ADMIN), the
  // platform's default by the system administrator (`settingsOwner`): approval tiers by contract
  // value and the playbook of standard terms. Declared before ":id" so their paths are never read
  // as a template id.
  @Get("approval-tiers")
  approvalTiers(@CurrentUser() actor: Actor) {
    return this.templates.catalog.getApprovalTiers(actor);
  }

  @Put("approval-tiers")
  @RequirePermission("contract-templates:update")
  setApprovalTiers(
    @CurrentUser() actor: Actor,
    @Body() body: SetApprovalTiersDto,
  ) {
    return this.templates.catalog.setApprovalTiers(actor, body);
  }

  @Delete("approval-tiers")
  @RequirePermission("contract-templates:update")
  resetApprovalTiers(@CurrentUser() actor: Actor) {
    return this.templates.catalog.resetApprovalTiers(actor);
  }

  @Get("approval-tiers/history")
  @RequirePermission("contract-templates:update")
  approvalTierHistory(@CurrentUser() actor: Actor) {
    return this.templates.catalog.settingsHistory("approval-tiers", actor);
  }

  // `?type=` reads or sets the playbook of one contract type (else the company's general one).
  @Get("term-standards")
  @RequirePermission("contract-templates:read")
  termStandards(@CurrentUser() actor: Actor, @Query("type") type?: string) {
    return this.templates.catalog.getTermStandards(actor, type || undefined);
  }

  @Put("term-standards")
  @RequirePermission("contract-templates:update")
  setTermStandards(
    @CurrentUser() actor: Actor,
    @Body() body: SetTermStandardsDto,
    @Query("type") type?: string,
  ) {
    return this.templates.catalog.setTermStandards(
      actor,
      body,
      type || undefined,
    );
  }

  @Delete("term-standards")
  @RequirePermission("contract-templates:update")
  resetTermStandards(
    @CurrentUser() actor: Actor,
    @Query("type") type?: string,
  ) {
    return this.templates.catalog.resetTermStandards(actor, type || undefined);
  }

  @Get("term-standards/history")
  @RequirePermission("contract-templates:update")
  termStandardHistory(
    @CurrentUser() actor: Actor,
    @Query("type") type?: string,
  ) {
    return this.templates.catalog.settingsHistory(
      "term-standards",
      actor,
      type || undefined,
    );
  }

  @Delete(":id")
  @HttpCode(204)
  @RequirePermission("contract-templates:delete")
  async remove(@CurrentUser() actor: Actor, @Param("id") id: string) {
    await this.templates.remove(actor, id);
  }

  @Put(":id/hidden")
  @RequirePermission("contract-templates:update")
  setHidden(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
    @Body() body: SetTemplateHiddenDto,
  ) {
    return this.templates.setHidden(actor, id, body.hidden);
  }

  @Get(":id/history")
  @RequirePermission("contract-templates:update")
  history(@CurrentUser() actor: Actor, @Param("id") id: string) {
    return this.templates.history(actor, id);
  }

  @Patch(":id")
  @RequirePermission("contract-templates:update")
  update(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
    @Body() body: UpdateTemplateDto,
  ) {
    return this.templates.update(actor, id, body);
  }
}
