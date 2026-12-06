import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';

/**
 * Единый формат ошибок:
 * { success:false, requestId, error:{ code, message, details? } }
 * Токены/пароли/ПДн в сообщения не попадают: берётся только стандартное message исключения.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { requestId?: string }>();
    const requestId =
      request.requestId ??
      (typeof request.headers['x-request-id'] === 'string'
        ? request.headers['x-request-id']
        : randomUUID());

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'Internal server error';
    let details: unknown;
    let explicitCode: string | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
        code = status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR';
      } else if (typeof res === 'object' && res !== null) {
        const body = res as Record<string, unknown>;
        // Прикладной код важнее статусного: AppError передаёт его в body.error.
        explicitCode = typeof body.error === 'string' ? body.error : undefined;
        code = explicitCode ?? (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');
        if (Array.isArray(body.message)) {
          details = body.message;
          message = 'Validation failed';
          code = 'VALIDATION_ERROR';
        } else if (typeof body.message === 'string') {
          message = body.message;
        }
      }
      if (!explicitCode) {
        if (status === HttpStatus.NOT_FOUND) code = 'NOT_FOUND';
        if (status === HttpStatus.UNAUTHORIZED) code = 'UNAUTHORIZED';
        if (status === HttpStatus.FORBIDDEN) code = 'FORBIDDEN';
        if (status === HttpStatus.CONFLICT) code = 'CONFLICT';
        if (status === HttpStatus.TOO_MANY_REQUESTS) code = 'RATE_LIMITED';
      }
    } else {
      this.logger.error(`Unhandled exception: ${(exception as Error)?.message ?? String(exception)}`);
    }

    response.status(status).json({
      success: false,
      requestId,
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
    });
  }
}
