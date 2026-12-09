import { Module } from "@nestjs/common";
import { TemplatesModule } from "../templates/templates.module";
import { ContractsController } from "./contracts.controller";
import { ContractCommentsService } from "./contract-comments.service";
import { ContractDeviationService } from "./contract-deviation.service";
import { ContractsService } from "./contracts.service";
import { InternalSigningController } from "./internal-signing.controller";
import { ResourceVersionInterceptor } from "./resource-version.interceptor";
import { SamplesController } from "./samples.controller";
import { SigningKeyGuard } from "./signing-key.guard";
import { SuggestionsController } from "./suggestions.controller";
import { SupplierLinkService } from "./supplier-link";

/**
 * Drafting, review and signing hand-off of contracts. It uses the catalogue (`TemplatesModule`)
 * for templates, rule sets and the company's settings.
 */
@Module({
  imports: [TemplatesModule],
  controllers: [
    // Before ContractsController, so /contracts/samples and /contracts/milestone-suggestions are
    // never read as a contract id.
    SamplesController,
    SuggestionsController,
    ContractsController,
    InternalSigningController,
  ],
  providers: [
    ContractsService,
    ContractCommentsService,
    ContractDeviationService,
    SupplierLinkService,
    SigningKeyGuard,
    ResourceVersionInterceptor,
  ],
  exports: [ContractsService],
})
export class ContractsModule {}
