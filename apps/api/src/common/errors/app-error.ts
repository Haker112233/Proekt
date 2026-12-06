import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Типизированные прикладные ошибки с машиночитаемым `code`.
 * Сообщения не содержат ПДн, секретов и значения кодов подтверждения.
 */
export class AppError extends HttpException {
  constructor(
    public readonly code: string,
    message: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    details?: unknown,
  ) {
    super({ error: code, message, ...(details !== undefined ? { details } : {}) }, status);
  }
}

export const ErrorCodes = {
  VALIDATION: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  PHONE_REQUIRED: 'PHONE_REQUIRED',
  PHONE_INVALID: 'PHONE_INVALID',
  PHONE_NOT_VERIFIED: 'PHONE_NOT_VERIFIED',
  ALREADY_REGISTERED: 'ALREADY_REGISTERED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  CODE_INVALID: 'CODE_INVALID',
  CODE_EXPIRED: 'CODE_EXPIRED',
  TOKEN_INVALID: 'TOKEN_INVALID',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  TOKEN_REUSED: 'TOKEN_REUSED',
  UNDERAGE: 'UNDERAGE',
  BIRTHDATE_IMMUTABLE: 'BIRTHDATE_IMMUTABLE',
  PROVIDER_NOT_CONFIGURED: 'PROVIDER_NOT_CONFIGURED',
  ACCOUNT_BLOCKED: 'ACCOUNT_BLOCKED',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
  DELETION_WINDOW_EXPIRED: 'DELETION_WINDOW_EXPIRED',
  ACCOUNT_PENDING_DELETION: 'ACCOUNT_PENDING_DELETION',
} as const;

export const notFound = (what: string) =>
  new AppError(ErrorCodes.NOT_FOUND, `${what} not found`, HttpStatus.NOT_FOUND);
export const unauthorized = (message = 'Unauthorized', code: string = ErrorCodes.UNAUTHORIZED) =>
  new AppError(code, message, HttpStatus.UNAUTHORIZED);
export const forbidden = (message = 'Forbidden', code: string = ErrorCodes.FORBIDDEN) =>
  new AppError(code, message, HttpStatus.FORBIDDEN);
export const badRequest = (message: string, code: string = ErrorCodes.VALIDATION) =>
  new AppError(code, message, HttpStatus.BAD_REQUEST);
export const conflict = (message: string, code: string = ErrorCodes.CONFLICT) =>
  new AppError(code, message, HttpStatus.CONFLICT);
