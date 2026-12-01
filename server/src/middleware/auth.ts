import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { ApiError } from '../lib/errors.js';

export type Role = 'ADMIN' | 'MANAGER' | 'STAFF' | 'VIEWER';

export interface AuthUser {
  id: number;
  email: string;
  fullName: string;
  role: Role;
}

export interface TokenPayload {
  sub: string;
  email: string;
  role: Role;
  name: string;
}

/** Narrow request type for handlers that run behind `requireAuth`. */
export interface AuthedRequest extends Request {
  user: AuthUser;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(user: AuthUser): string {
  const payload: TokenPayload = {
    sub: String(user.id),
    email: user.email,
    role: user.role,
    name: user.fullName,
  };
  return jwt.sign(payload, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    next(ApiError.unauthorized('A Bearer token is required'));
    return;
  }
  try {
    const payload = jwt.verify(header.slice('Bearer '.length), config.jwtSecret) as TokenPayload;
    const id = Number(payload.sub);
    if (!Number.isInteger(id)) throw new Error('invalid subject');
    req.user = { id, email: payload.email, fullName: payload.name, role: payload.role };
    next();
  } catch {
    next(ApiError.unauthorized('Invalid or expired token'));
  }
}

/** Populates req.user when a valid token is present but never rejects. */
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice('Bearer '.length), config.jwtSecret) as TokenPayload;
      const id = Number(payload.sub);
      if (Number.isInteger(id)) {
        req.user = { id, email: payload.email, fullName: payload.name, role: payload.role };
      }
    } catch {
      /* anonymous request */
    }
  }
  next();
}

/**
 * Role gate. Routes declare the roles that may execute them, so authorization
 * is enforced server-side regardless of what the UI renders.
 */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(ApiError.unauthorized());
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(
        ApiError.forbidden(
          `Role ${req.user.role} cannot perform this action. Allowed: ${roles.join(', ')}`,
        ),
      );
      return;
    }
    next();
  };
}

export const permissions: Record<Role, string[]> = {
  ADMIN: ['*'],
  MANAGER: [
    'product:write', 'warehouse:write', 'inventory:write', 'transfer:write',
    'order:write', 'order:cancel', 'analytics:read', 'user:read',
  ],
  STAFF: [
    'inventory:write', 'transfer:write', 'order:write', 'analytics:read',
  ],
  VIEWER: ['analytics:read'],
};
