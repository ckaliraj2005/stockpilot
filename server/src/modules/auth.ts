import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, queryOne } from '../db/pool.js';
import { ApiError } from '../lib/errors.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { parseBody, parseIdParam } from '../lib/validation.js';
import { optionalAuth, requireAuth, requireRole, signToken, type Role } from '../middleware/auth.js';
import type { Request } from 'express';

interface UserRow {
  id: number;
  email: string;
  password_hash: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  created_at: Date;
}

const publicUserColumns = `id, email, full_name AS "fullName", role, is_active AS "isActive", created_at AS "createdAt"`;

const registerSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().min(1).max(120),
  role: z.enum(['ADMIN', 'MANAGER', 'STAFF', 'VIEWER']).default('STAFF'),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const updateUserSchema = z
  .object({
    fullName: z.string().min(1).max(120).optional(),
    role: z.enum(['ADMIN', 'MANAGER', 'STAFF', 'VIEWER']).optional(),
    isActive: z.boolean().optional(),
    password: z.string().min(8).max(128).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'No fields to update' });

export const authRouter = Router();

/**
 * Bootstrap: when the users table is empty the first registration is allowed
 * and forced to ADMIN. Afterwards only an ADMIN can create accounts.
 */
authRouter.post(
  '/register',
  optionalAuth,
  asyncHandler(async (req: Request, res) => {
    const body = parseBody(registerSchema, req);
    const { count } = (await queryOne<{ count: number }>('SELECT count(*)::int AS count FROM users'))!;

    if (count > 0) {
      // Re-use the auth middleware path without throwing a different shape.
      if (!req.user || req.user.role !== 'ADMIN') {
        throw ApiError.forbidden('Only an administrator can create new accounts');
      }
    }

    const role: Role = count === 0 ? 'ADMIN' : body.role;
    const passwordHash = await bcrypt.hash(body.password, 10);
    const user = await queryOne<UserRow>(
      `INSERT INTO users (email, password_hash, full_name, role)
       VALUES (lower($1), $2, $3, $4)
       RETURNING ${publicUserColumns}`,
      [body.email, passwordHash, body.fullName, role],
    );
    res.status(201).json({ data: user });
  }),
);

authRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const body = parseBody(loginSchema, req);
    const user = await queryOne<UserRow>(
      'SELECT * FROM users WHERE email = lower($1)',
      [body.email],
    );
    // Constant-ish time: always run a hash comparison to avoid user enumeration.
    const hash = user?.password_hash ?? '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv';
    const valid = await bcrypt.compare(body.password, hash);
    if (!user || !valid) throw ApiError.unauthorized('Invalid email or password');
    if (!user.is_active) throw ApiError.forbidden('This account has been deactivated');

    const authUser = {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
    };
    res.json({ data: { token: signToken(authUser), user: authUser } });
  }),
);

authRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await queryOne(
      `SELECT ${publicUserColumns} FROM users WHERE id = $1`,
      [req.user!.id],
    );
    if (!user) throw ApiError.unauthorized('Account no longer exists');
    res.json({ data: user });
  }),
);

// ---------------------------------------------------------------------------
// User administration
// ---------------------------------------------------------------------------
authRouter.get(
  '/users',
  requireAuth,
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (_req, res) => {
    const users = await query(
      `SELECT ${publicUserColumns} FROM users ORDER BY created_at ASC`,
    );
    res.json({ data: users.rows });
  }),
);

authRouter.patch(
  '/users/:id',
  requireAuth,
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const body = parseBody(updateUserSchema, req);

    if (body.role && body.isActive === false && id === req.user!.id) {
      throw ApiError.badRequest('You cannot deactivate your own account');
    }

    const passwordHash = body.password ? await bcrypt.hash(body.password, 10) : null;
    const updated = await queryOne(
      `UPDATE users
          SET full_name = COALESCE($2, full_name),
              role = COALESCE($3, role),
              is_active = COALESCE($4, is_active),
              password_hash = COALESCE($5, password_hash)
        WHERE id = $1
        RETURNING ${publicUserColumns}`,
      [id, body.fullName ?? null, body.role ?? null, body.isActive ?? null, passwordHash],
    );
    if (!updated) throw ApiError.notFound('User');
    res.json({ data: updated });
  }),
);

