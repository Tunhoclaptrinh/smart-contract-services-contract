import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  PreconditionFailedException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseInterceptors,
} from "@nestjs/common";
import { CurrentUser, RequirePermission, type Actor } from "@sc/nest-common";
import { ContractCommentsService } from "./contract-comments.service";
import { ContractDeviationService } from "./contract-deviation.service";
import { ContractsService } from "./contracts.service";
import {
  ifMatchVersion,
  ResourceVersionInterceptor,
} from "./resource-version.interceptor";
import {
  CommentDto,
  CreateContractDto,
  ListContractsDto,
  TransitionDto,
  ReviewDeviationDto,
  UpdateContractDto,
  UpdateMembersDto,
  UpdateMilestonesDto,
} from "./dto";

/**
 * /contracts (openapi.yaml). Buyer drafters (`contracts:draft-write`: CONTRACT_OWNER,
 * LEGAL_REVIEWER) create and edit, `contracts:digitize` corrects the milestones; reading needs `contracts:read` and membership (BR-A01).
 */
@Controller("contracts")
@UseInterceptors(ResourceVersionInterceptor)
export class ContractsController {
  constructor(
    private readonly contracts: ContractsService,
    private readonly thread: ContractCommentsService,
    private readonly deviations: ContractDeviationService,
  ) {}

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
    @Headers("if-match") ifMatch?: string,
  ) {
    // The ETag a client kept (ResourceVersionInterceptor) must name the version it sends: a client
    // holding an older copy than its body claims is refused before anything is written.
    if (ifMatch !== undefined && ifMatchVersion(ifMatch, id) !== body.version)
      throw new PreconditionFailedException("IF_MATCH_MISMATCH");
    return this.contracts.update(actor, id, body);
  }

  // Correcting milestones is digitising the terms, hence contracts:digitize.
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

  // Who may take each action is checked by the service (party, role); reading is the floor.
  @Post(":id/transitions")
  @HttpCode(200)
  @RequirePermission("contracts:read")
  transition(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
    @Body() body: TransitionDto,
  ) {
    return this.contracts.transition(actor, id, body);
  }

  // A legal reviewer or the controller of the buyer, never the drafter: checked by the service.
  @Post(":id/deviation-review")
  @HttpCode(200)
  @RequirePermission("contracts:draft-read")
  reviewDeviation(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
    @Body() body: ReviewDeviationDto,
  ) {
    return this.deviations.review(actor, id, body);
  }

  // Signing (TV3) forwards a member's token, so membership is the check, as for reading.
  @Get(":id/package")
  @RequirePermission("contracts:read")
  packageTerms(@CurrentUser() actor: Actor, @Param("id") id: string) {
    return this.contracts.packageTerms(actor, id);
  }

  @Get(":id/comments")
  @RequirePermission("contracts:read")
  comments(@CurrentUser() actor: Actor, @Param("id") id: string) {
    return this.thread.comments(actor, id);
  }

  @Post(":id/comments")
  @RequirePermission("contracts:read")
  comment(
    @CurrentUser() actor: Actor,
    @Param("id") id: string,
    @Body() body: CommentDto,
  ) {
    return this.thread.comment(actor, id, body);
  }
}
