import { Controller, Get } from "@nestjs/common";
import { CurrentUser, type Actor } from "@sc/nest-common";
import { TemplatesService } from "./templates.service";

/**
 * `GET /templates` (openapi.yaml): any signed-in user. The token is checked by the global
 * JwtAuthGuard, so a call without one is 401 AUTHENTICATION_REQUIRED.
 */
@Controller("templates")
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  list(@CurrentUser() actor: Actor) {
    return this.templates.list(actor);
  }
}
