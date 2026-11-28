import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { CurrentUser, RequirePermission, type Actor } from "@sc/nest-common";
import { ContractsService } from "./contracts.service";
import {
  CreateContractDto,
  ListContractsDto,
  UpdateContractDto,
  UpdateMembersDto,
  UpdateMilestonesDto,
} from "./dto";

/**
 * /contracts (openapi.yaml). Buyer drafters (`contracts:draft-write`: CONTRACT_OWNER,
 * LEGAL_REVIEWER) create and edit, `contracts:digitize` corrects the milestones; reading needs `contracts:read` and membership (BR-A01).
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

  @Patch(":id")
  @RequirePermission("contracts:draft-write")
  update(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
    @Body() body: UpdateContractDto,
  ) {
    return this.contracts.update(actor, id, body);
  }

  // Correcting milestones is digitising the terms (CodeCash: contracts:digitize).
  @Put(":id/milestones")
  @RequirePermission("contracts:digitize")
  updateMilestones(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
    @Body() body: UpdateMilestonesDto,
  ) {
    return this.contracts.updateMilestones(actor, id, body);
  }

  @Put(":id/members")
  @RequirePermission("contracts:draft-write")
  updateMembers(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
    @Body() body: UpdateMembersDto,
  ) {
    return this.contracts.updateMembers(actor, id, body);
  }
}
