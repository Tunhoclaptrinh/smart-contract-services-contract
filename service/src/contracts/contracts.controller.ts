import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import { CurrentUser, RequirePermission, type Actor } from "@sc/nest-common";
import { ContractsService } from "./contracts.service";
import { CreateContractDto, ListContractsDto } from "./dto";

/**
 * /contracts (openapi.yaml). Buyer drafters (`contracts:draft-write`: CONTRACT_OWNER,
 * LEGAL_REVIEWER) create; reading needs `contracts:read` and membership (BR-A01).
 */
@Controller("contracts")
export class ContractsController {
  constructor(private readonly contracts: ContractsService) {}

  @Post()
  @RequirePermission("contracts:draft-write")
  create(@CurrentUser() actor: Actor, @Body() body: CreateContractDto) {
    return this.contracts.create(actor, body);
  }

  @Get()
  @RequirePermission("contracts:read")
  list(@CurrentUser() actor: Actor, @Query() query: ListContractsDto) {
    return this.contracts.list(actor, query);
  }

  @Get(":id")
  @RequirePermission("contracts:read")
  get(@CurrentUser() actor: Actor, @Param("id") id: string) {
    return this.contracts.get(actor, id);
  }
}
