import {
  Body,
  Controller,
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
import { CreateTemplateDto, ListTemplatesDto, UpdateTemplateDto } from "./dto";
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
