import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import {
  BaseController,
  bootstrapService,
  createBus,
  HealthController,
  JwtAuthGuard,
  PermissionsController,
  RolesGuard,
} from "@sc/nest-common";
import { ContractsModule } from "./contracts/contracts.module";
import { ContractsService } from "./contracts/contracts.service";
import { SupplierLinkService } from "./contracts/supplier-link";
import { StorageModule } from "./storage.module";
import { TemplatesModule } from "./templates/templates.module";
import { TemplatesService } from "./templates/templates.service";

/**
 * Contract service: templates, drafting and review of contracts (TV2). The chassis
 * (@sc/nest-common) gives it storage, CRUD, errors and startup; the service is two feature
 * modules (catalogue, contracts) on a shared storage module.
 */
@Module({
  imports: [StorageModule, TemplatesModule, ContractsModule],
  controllers: [HealthController, BaseController, PermissionsController],
  providers: [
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
  // The seed templates are written once, and stored money moved to whole VND, before the first
  // request; with a bus, contract listens for companies that sign up.
  beforeListen: async (app) => {
    await app.get(TemplatesService).seed();
    await app.get(ContractsService).upgradeStoredMoney();
    // Drafts waiting for a supplier with no account are linked when it registers (identity).
    if (process.env.BUS_URL)
      await app.get(SupplierLinkService).subscribe(createBus());
  },
});
