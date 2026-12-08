import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Res,
  UseGuards,
} from "@nestjs/common";
import { IsInt, IsString, Min } from "class-validator";
import { IdempotencyStore, Public, Repository } from "@sc/nest-common";
import type { Response } from "express";
import { ContractsService } from "./contracts.service";
import { SigningKeyGuard } from "./signing-key.guard";

/** Action authorization is in the service, so every unsupported action gets 403. */
export class SigningTransitionDto {
  @IsString() action!: string;
  @IsInt() @Min(1) version!: number;
}

@Public()
@UseGuards(SigningKeyGuard)
@Controller("internal/signing/contracts")
export class InternalSigningController {
  constructor(
    private readonly contracts: ContractsService,
    private readonly repo: Repository,
  ) {}

  @Get(":id")
  get(@Param("id") id: string) {
    return this.contracts.signingContract(id);
  }

  @Post(":id/transitions")
  @HttpCode(200)
  async transition(
    @Param("id") id: string,
    @Body() body: SigningTransitionDto,
    @Headers("idempotency-key") key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!key) throw new BadRequestException("IDEMPOTENCY_KEY_REQUIRED");
    const result = await new IdempotencyStore(this.repo).run(
      `service:signing POST /internal/signing/contracts/${id}/transitions`,
      key,
      body,
      async () => ({
        value: await this.contracts.signingTransition(id, body),
        statusCode: 200,
      }),
    );
    if (result.replayed) response.setHeader("Idempotent-Replayed", "true");
    return result.value;
  }
}
