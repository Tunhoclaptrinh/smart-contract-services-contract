import {
  type ArgumentsHost,
  BadGatewayException,
  Catch,
  HttpException,
  Injectable,
  Logger,
} from "@nestjs/common";
import { AllExceptionsFilter, Repository } from "@sc/nest-common";

/** The model declined, ran out of room or answered something unreadable. */
export const READER_FAILED = "MILESTONE_READER_FAILED";

/**
 * The contract reader calls an outside model (OpenAI or Anthropic). Whatever that call throws that
 * is not one of our HTTP errors (network down, rate limit, a refusal, malformed output) is
 * logged and answered as 502 MILESTONE_READER_FAILED, in the same problem+json as every other
 * error (it extends the chassis' filter). The web then falls back to typing by hand. Our own
 * errors (400, 422, 503 when no key is set) pass through unchanged.
 */
@Catch()
@Injectable()
export class ReaderFailureFilter extends AllExceptionsFilter {
  private readonly readerLog = new Logger(ReaderFailureFilter.name);

  constructor(repo: Repository) {
    super(repo);
  }

  override async catch(error: unknown, host: ArgumentsHost) {
    if (error instanceof HttpException) return super.catch(error, host);
    this.readerLog.warn(`milestone reader failed: ${String(error)}`);
    return super.catch(new BadGatewayException(READER_FAILED), host);
  }
}
