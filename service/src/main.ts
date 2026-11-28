import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import {
  BaseController,
  BaseService,
  bootstrapService,
  HealthController,
  JwtAuthGuard,
  PermissionsController,
  Repository,
  RolesGuard,
} from "@sc/nest-common";
import { TemplatesController } from "./templates/templates.controller";
import { TemplatesService } from "./templates/templates.service";

/**
 * Contract service: templates, drafting and review of contracts (TV2). The chassis
 * (@sc/nest-common) gives it storage, CRUD, errors and startup.
 */
@Module({
  controllers: [
    HealthController,
    BaseController,
    PermissionsController,
    TemplatesController,
  ],
  providers: [
    Repository,
    BaseService,
    TemplatesService,
    // Order matters: the token sets req.user, then roles and permissions are checked.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
class ServiceModule {}

void bootstrapService({
  module: ServiceModule,
  name: "contract",
  port: 3002,
  // The seed templates are written once, before the first request.
  beforeListen: async (app) => {
    await app.get(TemplatesService).seed();
  },
});
