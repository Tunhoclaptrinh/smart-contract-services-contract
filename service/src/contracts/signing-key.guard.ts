import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, timingSafeEqual } from "node:crypto";

@Injectable()
export class SigningKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const expected = process.env.SIGNING_CONTRACT_KEY;
    if (!expected || expected.length < 32)
      throw new ServiceUnavailableException("SIGNING_KEY_NOT_CONFIGURED");
    const key = context.switchToHttp().getRequest().headers["x-signing-key"];
    if (
      typeof key !== "string" ||
      key.length < 32 ||
      !timingSafeEqual(
        createHash("sha256").update(key).digest(),
        createHash("sha256").update(expected).digest(),
      )
    )
      throw new UnauthorizedException("INVALID_SIGNING_KEY");
    return true;
  }
}
