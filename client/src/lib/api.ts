export type Role = 'ADMIN' | 'MANAGER' | 'STAFF' | 'VIEWER';

export interface User {
  id: number;
  email: string;
  fullName: string;
  role: Role;
  isActive?: boolean;
  createdAt?: string;
}

export interface Product {
  id: number;
  sku: string;
  name: string;
  description: string;
  hsnCode?: string;
  gstRatePercent?: number;
  unitPriceCents: number;
  wholesalePriceCents?: number;
  costPriceCents: number;
  reorderLevel: number;
  isActive: boolean;
  totalOnHand?: number;
  totalAvailable?: number;
  stock?: InventoryRow[];
}

export interface Warehouse {
  id: number;
  code: string;
  name: string;
  address: string;
  isActive: boolean;
  skuCount?: number;
  unitsOnHand?: number;
  unitsAvailable?: number;
  inventoryValueCents?: number;
}

export interface InventoryRow {
  id: number;
  productId: number;
  sku: string;
  productName: string;
  warehouseId: number;
  warehouseName: string;
  warehouseCode: string;
  quantityOnHand: number;
  quantityReserved: number;
  quantityAvailable: number;
  reorderLevel: number;
  unitPriceCents: number;
  stockValueCents: number;
  updatedAt: string;
}

export interface Movement {
  id: number;
  productId: number;
  sku: string;
  productName: string;
  warehouseId: number;
  warehouseName: string;
  type: string;
  quantityDelta: number;
  reservedDelta: number;
  referenceType: string;
  referenceId: number | null;
  note: string;
  createdByName: string | null;
  createdAt: string;
}

export type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'FULFILLED' | 'CANCELLED' | 'REFUNDED';

export interface Order {
  id: number;
  orderNumber: string;
  status: OrderStatus;
  warehouseId: number;
  warehouseName: string;
  customerId: number;
  customerName: string;
  subtotalCents: number;
  totalCents: number;
  notes: string;
  createdAt: string;
  paidAt: string | null;
  fulfilledAt: string | null;
  cancelledAt: string | null;
  items?: OrderItem[];
  reservationExpiresAt?: string;
}

export interface OrderItem {
  id: number;
  productId: number;
  sku: string;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface OrderDetail extends Order {
  customerEmail: string;
  customerPhone: string;
  customerGstin?: string;
  customerShippingAddress?: string;
  items: OrderItem[];
  reservations: Array<{
    id: number;
    productId: number;
    sku: string;
    quantity: number;
    status: string;
    expiresAt: string;
  }>;
  payment: {
    id: number;
    amountCents: number;
    method: string;
    status: string;
    transactionRef: string;
    createdAt: string;
  } | null;
  refunds: Array<{ id: number; amountCents: number; reason: string; status: string; createdAt: string }>;
  history: Array<{ fromStatus: string | null; toStatus: string; reason: string; createdAt: string }>;
}

export interface Transfer {
  id: number;
  transferNumber: string;
  status: 'IN_TRANSIT' | 'COMPLETED' | 'CANCELLED';
  fromWarehouseId: number;
  fromWarehouseName: string;
  toWarehouseId: number;
  toWarehouseName: string;
  note: string;
  createdAt: string;
  completedAt: string | null;
  cancelledAt: string | null;
  createdByName: string | null;
  items?: Array<{ productId: number; sku: string; productName: string; quantity: number }>;
}

export interface Customer {
  id: number;
  name: string;
  email: string;
  phone: string;
  gstin?: string;
  shippingAddress?: string;
  creditLimitCents?: number;
  orderCount?: number;
  lifetimeValueCents?: number;
}

export interface Summary {
  windowDays: number;
  revenueCents: number;
  refundedCents: number;
  orders: number;
  paidOrders: number;
  averageOrderCents: number;
  unitsOnHand: number;
  unitsReserved: number;
  inventoryValueCents: number;
  retailValueCents: number;
  skuCount: number;
  lowStockCount: number;
  activeReservations: number;
  ordersByStatus: Array<{ status: OrderStatus; count: number; valueCents: number }>;
}

export interface Paginated<T> {
  data: T[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

const TOKEN_KEY = 'stockpilot.token';
const USER_KEY = 'stockpilot.user';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string, user?: User) => {
    localStorage.setItem(TOKEN_KEY, token);
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  user: (): User | null => {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as User;
    } catch {
      return null;
    }
  },
  clear: () => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const BASE_URL = import.meta.env.VITE_API_URL ?? '';

interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  const token = tokenStore.get();
  if (token) headers.authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(`${BASE_URL}/api${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the API. Is the server running?');
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;

  if (!response.ok) {
    const error = (payload as ApiErrorBody)?.error;
    if (response.status === 401) {
      tokenStore.clear();
      window.dispatchEvent(new Event('stockpilot:logout'));
    }
    throw new ApiError(
      response.status,
      error?.code ?? 'UNKNOWN',
      error?.message ?? `Request failed (${response.status})`,
      error?.details,
    );
  }
  return payload as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    request<T>(path, { method: 'POST', body, headers }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body }),

  login: (email: string, password: string) =>
    request<{ data: { token: string; user: User } }>('/auth/login', {
      method: 'POST',
      body: { email, password },
    }),
  me: () => request<{ data: User }>('/auth/me'),
  register: (body: { email: string; password: string; fullName: string; role: Role }) =>
    request<{ data: User }>('/auth/register', { method: 'POST', body }),
  users: () => request<{ data: User[] }>('/auth/users'),
  updateUser: (id: number, body: Partial<{ fullName: string; role: Role; isActive: boolean; password: string }>) =>
    request<{ data: User }>(`/auth/users/${id}`, { method: 'PATCH', body }),
};

// The demo dataset is Indian (Kaveri Silks & Textiles). The API keeps money as
// integer minor units; for INR those units are paise.
export function formatMoney(cents: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format((cents ?? 0) / 100);
}

export function formatCompactMoney(cents: number): string {
  const value = (cents ?? 0) / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    notation: value >= 10_000 ? 'compact' : 'standard',
    maximumFractionDigits: value >= 10_000 ? 1 : 0,
  }).format(value);
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatDay(value: string): string {
  return new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
