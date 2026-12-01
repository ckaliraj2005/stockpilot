import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ApiResponse<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

export class TestClient {
  constructor(private baseUrl: string) {}

  async request<T = any>(
    method: string,
    path: string,
    options: { body?: unknown; token?: string; headers?: Record<string, string> } = {},
  ): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: response.status, body: body as T, headers: response.headers };
  }

  get<T = any>(path: string, token?: string) {
    return this.request<T>('GET', path, { token });
  }
  post<T = any>(path: string, body?: unknown, token?: string, headers?: Record<string, string>) {
    return this.request<T>('POST', path, { body, token, headers });
  }
  patch<T = any>(path: string, body?: unknown, token?: string) {
    return this.request<T>('PATCH', path, { body, token });
  }
}

let server: Server | undefined;

export async function startServer(): Promise<TestClient> {
  if (server) throw new Error('Server already started');
  const { createApp } = await import('../src/app.js');
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;
  return new TestClient(`http://127.0.0.1:${address.port}`);
}

export async function stopServer(): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve, reject) =>
    server!.close((error) => (error ? reject(error) : resolve())),
  );
  server = undefined;
  const { pool } = await import('../src/db/pool.js');
  await pool.end();
}

export interface Fixtures {
  adminToken: string;
  managerToken: string;
  staffToken: string;
  viewerToken: string;
  warehouseId: number;
  warehouseBId: number;
  productId: number;
  productBId: number;
}

/** Creates a fresh schema plus a minimal, deterministic data set. */
export async function setupDatabase(api: TestClient): Promise<Fixtures> {
  const { resetDatabase } = await import('../src/db/migrate.js');
  const { query } = await import('../src/db/pool.js');
  await resetDatabase();

  const register = async (email: string, fullName: string, password: string) =>
    api.post<{ data: { id: number } }>('/api/auth/register', { email, fullName, password });

  // First registration bootstraps the ADMIN account.
  const admin = await register('admin@test.dev', 'Admin', 'Password123!');
  const adminToken = (
    await api.post<{ data: { token: string } }>('/api/auth/login', {
      email: 'admin@test.dev',
      password: 'Password123!',
    })
  ).body.data.token;

  const makeUser = async (email: string, name: string, role: string) => {
    await api.post('/api/auth/register', { email, fullName: name, password: 'Password123!', role }, adminToken);
    const login = await api.post<{ data: { token: string } }>('/api/auth/login', {
      email,
      password: 'Password123!',
    });
    return login.body.data.token;
  };

  const managerToken = await makeUser('manager@test.dev', 'Manager', 'MANAGER');
  const staffToken = await makeUser('staff@test.dev', 'Staff', 'STAFF');
  const viewerToken = await makeUser('viewer@test.dev', 'Viewer', 'VIEWER');
  void admin;

  const warehouse = async (code: string, name: string): Promise<number> => {
    const response = await api.post<{ data: { id: number } }>(
      '/api/warehouses',
      { code, name, address: 'Test address' },
      adminToken,
    );
    return response.body.data.id;
  };
  const warehouseId = await warehouse('WH-A', 'Warehouse A');
  const warehouseBId = await warehouse('WH-B', 'Warehouse B');

  const product = async (sku: string, name: string, price: number, cost: number, reorder = 5) => {
    const response = await api.post<{ data: { id: number } }>(
      '/api/products',
      { sku, name, unitPriceCents: price, costPriceCents: cost, reorderLevel: reorder },
      adminToken,
    );
    return response.body.data.id;
  };
  const productId = await product('SKU-A', 'Widget A', 2500, 1200, 5);
  const productBId = await product('SKU-B', 'Widget B', 1000, 400, 5);

  await query(
    `INSERT INTO inventory (product_id, warehouse_id, quantity_on_hand)
     VALUES ($1,$2,$3), ($4,$2,$5), ($1,$6,$7), ($4,$6,$8)`,
    [productId, warehouseId, 10, productBId, 50, warehouseBId, 100, 100],
  );

  return {
    adminToken,
    managerToken,
    staffToken,
    viewerToken,
    warehouseId,
    warehouseBId,
    productId,
    productBId,
  };
}

export function orderPayload(
  fixtures: Pick<Fixtures, 'warehouseId' | 'productId' | 'productBId'>,
  overrides: Record<string, unknown> = {},
) {
  return {
    customer: { name: 'Test Customer', email: 'customer@test.dev', phone: '+1 555 0100' },
    warehouseId: fixtures.warehouseId,
    items: [{ productId: fixtures.productId, quantity: 1 }],
    ...overrides,
  };
}

export async function stockOf(warehouseId: number, productId: number) {
  const { queryOne } = await import('../src/db/pool.js');
  return (await queryOne<{ onHand: number; reserved: number }>(
    `SELECT quantity_on_hand AS "onHand", quantity_reserved AS "reserved"
       FROM inventory WHERE warehouse_id = $1 AND product_id = $2`,
    [warehouseId, productId],
  ))!;
}
