import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from "@nestjs/common";
import type { Response } from "express";
import { type Observable, tap } from "rxjs";

/** A body that names one versioned record: a contract, a template, a setting. */
type Versioned = { id?: unknown; version: number };

const isVersioned = (body: unknown): body is Versioned =>
  typeof body === "object" &&
  body !== null &&
  typeof (body as { version?: unknown }).version === "number";

/**
 * Optimistic locking made visible: every response that returns one versioned record also says its
 * version in headers, `ETag: W/"<id>:<version>"` and `X-Resource-Version: <version>`. A client
 * keeps the header and sends the version back on PATCH; an older one is 409 VERSION_CONFLICT.
 * Lists and empty bodies get no header. Runs inside the chassis' envelope, so it sees the
 * handler's own value.
 */
@Injectable()
export class ResourceVersionInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const response = context.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      tap((body) => {
        if (!isVersioned(body) || response.headersSent) return;
        response.setHeader("X-Resource-Version", String(body.version));
        response.setHeader(
          "ETag",
          `W/"${String(body.id ?? "")}:${body.version}"`,
        );
      }),
    );
  }
}
