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
import { CreateTemplateDto, ListTemplatesDto, UpdateTemplateDto } from "./dto";
import { SetApprovalTiersDto } from "./catalog.dto";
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

  // Approval tiers by contract value: read by drafting (any signed-in user), set by the system
  // administrator. Declared before ":id/history" so "approval-tiers" is never read as a template id.
  @Get("approval-tiers")
  approvalTiers() {
    return this.templates.catalog.getApprovalTiers();
  }

  @Put("approval-tiers")
  @RequirePermission("contract-templates:update")
  setApprovalTiers(
    @CurrentUser() actor: Actor,
    @Body() body: SetApprovalTiersDto,
  ) {
    return this.templates.catalog.setApprovalTiers(actor, body);
  }

  @Get("approval-tiers/history")
  @RequirePermission("contract-templates:update")
  approvalTierHistory() {
    return this.templates.catalog.history("approval-tiers", "DEFAULT");
  }

  @Delete(":id")
  @HttpCode(204)
  @RequirePermission("contract-templates:delete")
  async remove(@CurrentUser() actor: Actor, @Param("id") id: string) {
    await this.templates.remove(actor, id);
  }

  @Get(":id/history")
  @RequirePermission("contract-templates:update")
  history(@Param("id") id: string) {
    return this.templates.history(id);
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
