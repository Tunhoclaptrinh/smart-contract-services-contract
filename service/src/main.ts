import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import {
  BaseController,
  BaseService,
  bootstrapService,
  createBus,
  HealthController,
  JwtAuthGuard,
  PermissionsController,
  Repository,
  RolesGuard,
} from "@sc/nest-common";
import { InternalSigningController } from "./contracts/internal-signing.controller";
import { SigningKeyGuard } from "./contracts/signing-key.guard";
import { ContractsController } from "./contracts/contracts.controller";
import { SamplesController } from "./contracts/samples.controller";
import { SuggestionsController } from "./contracts/suggestions.controller";
import { ContractsService } from "./contracts/contracts.service";
import { SupplierLinkService } from "./contracts/supplier-link";
import { CatalogController } from "./templates/catalog.controller";
import { CatalogService } from "./templates/catalog";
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
    CatalogController,
    // Before ContractsController, so /contracts/samples and /contracts/milestone-suggestions are
    // never read as a contract id.
    SamplesController,
    SuggestionsController,
    ContractsController,
    InternalSigningController,
  ],
  providers: [
    Repository,
    BaseService,
    TemplatesService,
    CatalogService,
    ContractsService,
    SupplierLinkService,
    SigningKeyGuard,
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
