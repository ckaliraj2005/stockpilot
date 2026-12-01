import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, formatCompactMoney, formatDate, formatDay, formatMoney } from '../lib/api';
import type {
  InventoryRow,
  Order,
  Paginated,
  Summary,
} from '../lib/api';
import { Card, Loading, PageHeader, StatCard, StatusBadge } from '../components/ui';

const STATUS_COLORS: Record<string, string> = {
  PENDING_PAYMENT: '#f59e0b',
  PAID: '#3b82f6',
  FULFILLED: '#10b981',
  CANCELLED: '#94a3b8',
  REFUNDED: '#8b5cf6',
};

interface TrendPoint { day: string; orders: number; revenueCents: number }
interface WarehouseStat {
  id: number; code: string; name: string; unitsOnHand: number;
  unitsReserved: number; unitsAvailable: number; valueCents: number; skuCount: number;
}
interface TopProduct { id: number; sku: string; name: string; unitsSold: number; revenueCents: number }

export function DashboardPage() {
  const summary = useQuery({
    queryKey: ['analytics', 'summary'],
    queryFn: () => api.get<{ data: Summary }>('/analytics/summary?days=30'),
  });
  const trend = useQuery({
    queryKey: ['analytics', 'trend'],
    queryFn: () => api.get<{ data: TrendPoint[] }>('/analytics/sales-trend?days=30'),
  });
  const warehouses = useQuery({
    queryKey: ['analytics', 'warehouses'],
    queryFn: () => api.get<{ data: WarehouseStat[] }>('/analytics/inventory-by-warehouse'),
  });
  const topProducts = useQuery({
    queryKey: ['analytics', 'top-products'],
    queryFn: () => api.get<{ data: TopProduct[] }>('/analytics/top-products?days=30&limit=6'),
  });
  const lowStock = useQuery({
    queryKey: ['analytics', 'low-stock'],
    queryFn: () => api.get<{ data: Array<{ id: number; sku: string; name: string; reorderLevel: number; available: number }> }>(
      '/analytics/low-stock',
    ),
  });
  const recent = useQuery({
    queryKey: ['orders', 'recent'],
    queryFn: () => api.get<Paginated<Order>>('/orders?pageSize=6'),
  });

  if (summary.isLoading) return <Loading label="Loading dashboard…" />;
  if (summary.isError || !summary.data) return <p className="muted">Could not load analytics.</p>;

  const data = summary.data.data;
  const statusData = data.ordersByStatus.map((row) => ({
    name: row.status,
    value: row.count,
    valueCents: row.valueCents,
  }));

  return (
    <div className="stack-lg">
      <PageHeader
        title="Command center"
        subtitle="Last 30 days across every warehouse"
        actions={
          <Link to="/orders/new" className="btn btn-primary">
            + New order
          </Link>
        }
      />

      <div className="stat-grid">
        <StatCard
          label="Net revenue"
          value={formatCompactMoney(data.revenueCents)}
          hint={`${data.paidOrders} paid orders · ${formatCompactMoney(data.refundedCents)} refunded`}
          tone="positive"
        />
        <StatCard
          label="Inventory value"
          value={formatCompactMoney(data.inventoryValueCents)}
          hint={`${data.unitsOnHand.toLocaleString()} units at cost`}
        />
        <StatCard
          label="Reserved stock"
          value={data.unitsReserved.toLocaleString()}
          hint={`${data.activeReservations} active reservations`}
          tone="warning"
        />
        <StatCard
          label="Low stock SKUs"
          value={data.lowStockCount}
          hint="At or below reorder level"
          tone={data.lowStockCount > 0 ? 'danger' : 'positive'}
        />
      </div>

      <div className="grid-2">
        <Card title="Revenue trend" subtitle="Paid & fulfilled orders per day">
          <div className="chart">
            <ResponsiveContainer width="100%" height={260}>
              <AreaChart data={trend.data?.data ?? []}>
                <defs>
                  <linearGradient id="revenue" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#4f46e5" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="#4f46e5" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#eef0f6" vertical={false} />
                <XAxis dataKey="day" tickFormatter={formatDay} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} minTickGap={24} />
                <YAxis tickFormatter={(value) => `$${Math.round(Number(value) / 100)}`} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} width={54} />
                <Tooltip
                  formatter={(value) => [formatMoney(Number(value)), 'Revenue']}
                  labelFormatter={(value) => new Date(String(value)).toLocaleDateString()}
                />
                <Area type="monotone" dataKey="revenueCents" stroke="#4f46e5" strokeWidth={2} fill="url(#revenue)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="Orders by status" subtitle="Funnel across the window">
          <div className="chart pie-chart">
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie data={statusData} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={3}>
                  {statusData.map((entry) => (
                    <Cell key={entry.name} fill={STATUS_COLORS[entry.name] ?? '#94a3b8'} />
                  ))}
                </Pie>
                <Tooltip formatter={(value, name) => [`${value} orders`, String(name).replace(/_/g, ' ')]} />
              </PieChart>
            </ResponsiveContainer>
            <ul className="legend">
              {statusData.map((entry) => (
                <li key={entry.name}>
                  <span className="legend-dot" style={{ background: STATUS_COLORS[entry.name] ?? '#94a3b8' }} />
                  <span className="legend-label">{entry.name.replace(/_/g, ' ').toLowerCase()}</span>
                  <span className="legend-value">{entry.value}</span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      </div>

      <div className="grid-2">
        <Card title="Stock by warehouse" subtitle="Units available after reservations">
          <div className="chart">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={warehouses.data?.data ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eef0f6" vertical={false} />
                <XAxis dataKey="code" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(value) => [`${Number(value).toLocaleString()} units`, 'Available']} />
                <Bar dataKey="unitsAvailable" fill="#4f46e5" radius={[6, 6, 0, 0]} maxBarSize={56} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="Top products" subtitle="Revenue in the last 30 days">
          {topProducts.data?.data.length ? (
            <ul className="rank-list">
              {topProducts.data.data.map((product, index) => {
                const max = topProducts.data.data[0]?.revenueCents || 1;
                return (
                  <li key={product.id}>
                    <span className="rank-index">{String(index + 1).padStart(2, '0')}</span>
                    <div className="rank-main">
                      <div className="rank-row">
                        <span className="rank-name">{product.name}</span>
                        <span className="rank-value">{formatMoney(product.revenueCents)}</span>
                      </div>
                      <div className="rank-bar">
                        <span style={{ width: `${Math.max(6, (product.revenueCents / max) * 100)}%` }} />
                      </div>
                    </div>
                    <span className="rank-units">{product.unitsSold} sold</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">No sales yet.</p>
          )}
        </Card>
      </div>

      <div className="grid-2">
        <Card
          title="Recent orders"
          actions={<Link to="/orders" className="link">View all →</Link>}
          padded={false}
        >
          <table className="table compact">
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Status</th>
                <th className="right">Total</th>
                <th className="right">Placed</th>
              </tr>
            </thead>
            <tbody>
              {(recent.data?.data ?? []).map((order) => (
                <tr key={order.id}>
                  <td><Link className="mono link" to={`/orders/${order.id}`}>{order.orderNumber}</Link></td>
                  <td>{order.customerName}</td>
                  <td><StatusBadge status={order.status} /></td>
                  <td className="right mono">{formatMoney(order.totalCents)}</td>
                  <td className="right muted small">{formatDate(order.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card title="Reorder alerts" subtitle="At or below reorder level" padded={false}>
          {lowStock.data?.data.length ? (
            <table className="table compact">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="right">Available</th>
                  <th className="right">Reorder at</th>
                </tr>
              </thead>
              <tbody>
                {lowStock.data.data.map((product) => (
                  <tr key={product.id}>
                    <td>
                      <div className="cell-title">{product.name}</div>
                      <div className="cell-sub mono">{product.sku}</div>
                    </td>
                    <td className="right">
                      <span className={`pill ${product.available <= 0 ? 'pill-danger' : 'pill-warning'}`}>
                        {product.available}
                      </span>
                    </td>
                    <td className="right muted">{product.reorderLevel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted" style={{ padding: 20 }}>Stock levels look healthy.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
