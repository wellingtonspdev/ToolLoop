import { randomUUID } from 'node:crypto';
import { Injectable, Logger, NestMiddleware } from '@nestjs/common';

const REQUEST_ID_PATTERN = /^[\x21-\x7E]{1,128}$/;

export interface RequestWithContext {
  method: string;
  originalUrl?: string;
  url: string;
  path?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  requestId?: string;
}

export interface ResponseWithHeader {
  statusCode: number;
  setHeader(name: string, value: string): void;
  on(event: 'finish', listener: () => void): void;
}

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HttpAccess');

  use(req: RequestWithContext, res: ResponseWithHeader, next: () => void): void {
    const incomingHeader = req.headers['x-request-id'];
    const rawId = Array.isArray(incomingHeader) ? incomingHeader[0] : incomingHeader;
    const requestId = rawId && REQUEST_ID_PATTERN.test(rawId) ? rawId : randomUUID();

    req.requestId = requestId;
    res.setHeader('x-request-id', requestId);

    const startedAt = Date.now();
    res.on('finish', () => {
      const durationMs = Date.now() - startedAt;
      const route = req.path ?? req.originalUrl ?? req.url;
      this.logger.log(
        JSON.stringify({
          service: 'api',
          requestId,
          method: req.method,
          route,
          statusCode: res.statusCode,
          durationMs,
        }),
      );
    });

    next();
  }
}
