import { Module } from "@nestjs/common";
import { CatalogController } from "./catalog.controller";
import { CatalogService } from "./catalog";
import { TemplatesController } from "./templates.controller";
import { TemplatesService } from "./templates.service";

/**
 * Catalogue of the drafting rules: contract types, milestone types and workflows, contract
 * templates, approval tiers and the playbook of standard terms. Contracts read them through the
 * services it exports.
 */
@Module({
  controllers: [TemplatesController, CatalogController],
  providers: [TemplatesService, CatalogService],
  exports: [TemplatesService, CatalogService],
})
export class TemplatesModule {}
