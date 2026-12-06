import { Catch, HttpException, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { ArgumentsHost, HttpServer } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { randomUUID } from 'node:crypto';

export class PosOverloadedException extends ServiceUnavailableException {
  constructor() {
    super({
      statusCode: 503,
      code: 'POS_OVERLOADED',
      message: 'Caixas ocupados. Tente novamente com a mesma chave.',
      retryAfterSeconds: 1,
    });
  }
}

@Catch()
export class PosHttpErrors extends BaseExceptionFilter {
  private readonly logger = new Logger(PosHttpErrors.name);

  constructor(private readonly adapter: HttpServer) { super(adapter); }

  override catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<{ path?: string; method?: string }>();
    const response = http.getResponse<unknown>();
    if (exception instanceof PosOverloadedException && !this.adapter.isHeadersSent(response)) {
      this.adapter.setHeader(response, 'Retry-After', '1');
    }
    if (exception instanceof HttpException || !request.path?.includes('/pos/')) {
      super.catch(exception, host);
      return;
    }
    const correlationId = randomUUID();
    const detail = exception instanceof Error ? exception : undefined;
    const rawCode = (detail as (Error & { code?: unknown }) | undefined)?.code;
    const code = typeof rawCode === 'string' && /^[A-Z][A-Z0-9_]{2,29}$/.test(rawCode) ? rawCode : undefined;
    const className = detail?.name && /^[A-Za-z0-9_]{1,50}$/.test(detail.name) ? detail.name : 'Unknown';
    const frames = detail?.stack?.split('\n').slice(1, 9).flatMap((frame) =>
      frame.match(/[/\\]([\w.-]+\.(?:[cm]?js|ts):\d+:\d+)\)?$/)?.slice(1) ?? []);
    this.logger.error({ correlationId, method: request.method, className, code, frames });
    if (this.adapter.isHeadersSent(response)) {
      this.adapter.end(response);
      return;
    }
    this.adapter.setHeader(response, 'X-Request-Id', correlationId);
    this.adapter.reply(response, { statusCode: 500, message: 'Internal server error', correlationId }, 500);
  }
}
