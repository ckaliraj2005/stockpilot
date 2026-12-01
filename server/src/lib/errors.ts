export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INSUFFICIENT_STOCK'
  | 'INVALID_STATE_TRANSITION'
  | 'IDEMPOTENCY_CONFLICT'
  | 'IDEMPOTENCY_IN_PROGRESS'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(status: number, code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static badRequest(message: string, details?: unknown) {
    return new ApiError(400, 'VALIDATION_ERROR', message, details);
  }
  static unauthorized(message = 'Authentication required') {
    return new ApiError(401, 'UNAUTHORIZED', message);
  }
  static forbidden(message = 'You do not have permission to perform this action') {
    return new ApiError(403, 'FORBIDDEN', message);
  }
  static notFound(resource = 'Resource') {
    return new ApiError(404, 'NOT_FOUND', `${resource} not found`);
  }
  static conflict(message: string, code: ErrorCode = 'CONFLICT') {
    return new ApiError(409, code, message);
  }
  static insufficientStock(message: string, details?: unknown) {
    return new ApiError(409, 'INSUFFICIENT_STOCK', message, details);
  }
  static invalidTransition(message: string) {
    return new ApiError(409, 'INVALID_STATE_TRANSITION', message);
  }
}

export interface StockShortage {
  productId: number;
  sku: string;
  productName: string;
  warehouseId: number;
  requested: number;
  available: number;
}

export class InsufficientStockError extends ApiError {
  constructor(shortages: StockShortage[]) {
    super(
      409,
      'INSUFFICIENT_STOCK',
      'Not enough stock is available to reserve this order',
      { shortages },
    );
    this.name = 'InsufficientStockError';
  }
}
