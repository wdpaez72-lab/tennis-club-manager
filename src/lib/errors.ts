/**
 * Typed application errors. Services throw these; API route handlers map them
 * to JSON envelopes and server actions map them to Spanish UI messages.
 * Stack traces and raw database errors are never exposed to users.
 */
export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(
    message: string,
    options: { code: string; status: number; details?: unknown; cause?: unknown },
  ) {
    super(message, { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code;
    this.status = options.status;
    this.details = options.details;
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Debes iniciar sesión para continuar.') {
    super(message, { code: 'UNAUTHORIZED', status: 401 });
  }
}

export class ForbiddenError extends AppError {
  constructor(
    message = 'No tienes permisos para realizar esta acción.',
    options?: { details?: unknown; code?: string },
  ) {
    super(message, { code: options?.code ?? 'FORBIDDEN', status: 403, details: options?.details });
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'El recurso solicitado no existe.') {
    super(message, { code: 'NOT_FOUND', status: 404 });
  }
}

export class ConflictError extends AppError {
  constructor(
    message = 'La operación entra en conflicto con el estado actual.',
    details?: unknown,
  ) {
    super(message, { code: 'CONFLICT', status: 409, details });
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Los datos enviados no son válidos.', details?: unknown) {
    super(message, { code: 'VALIDATION_ERROR', status: 422, details });
  }
}

export class RateLimitError extends AppError {
  constructor(
    message = 'Demasiados intentos. Espera un momento e inténtalo de nuevo.',
    details?: unknown,
  ) {
    super(message, { code: 'RATE_LIMITED', status: 429, details });
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'El servicio no está disponible en este momento.', details?: unknown) {
    super(message, { code: 'SERVICE_UNAVAILABLE', status: 503, details });
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function getErrorMessage(error: unknown, fallback = 'Ocurrió un error inesperado.'): string {
  if (isAppError(error)) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
