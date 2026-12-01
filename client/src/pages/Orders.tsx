import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, formatDate, formatMoney, type Order, type OrderStatus, type Paginated } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Card, EmptyState, Loading, PageHeader, StatusBadge } from '../components/ui';

const STATUS_FILTERS: Array<{ label: string; value: OrderStatus | '' }> = [
  { label: 'All', value: '' },
  { label: 'Pending payment', value: 'PENDING_PAYMENT' },
  { label: 'Paid', value: 'PAID' },
  { label: 'Fulfilled', value: 'FULFILLED' },
  { label: 'Cancelled', value: 'CANCELLED' },
  { label: 'Refunded', value: 'REFUNDED' },
];

export function OrdersPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState<OrderStatus | ''>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const orders = useQuery({
    queryKey: ['orders', status, search, page],
    queryFn: () =>
      api.get<Paginated<Order>>(
        `/orders?page=${page}&pageSize=15${status ? `&status=${status}` : ''}${
          search ? `&search=${encodeURIComponent(search)}` : ''
        }`,
      ),
  });

  return (
    <div className="stack-lg">
      <PageHeader
        title="Orders"
        subtitle="Every order, its reservation state and payment status"
        actions={
          can('ADMIN', 'MANAGER', 'STAFF') && (
            <Link to="/orders/new" className="btn btn-primary">+ New order</Link>
          )
        }
      />

      <div className="toolbar">
        <div className="tabs">
          {STATUS_FILTERS.map((filter) => (
            <button
              key={filter.value}
              className={`tab ${status === filter.value ? 'active' : ''}`}
              onClick={() => {
                setStatus(filter.value);
                setPage(1);
              }}
            >
              {filter.label}
            </button>
          ))}
        </div>
        <input
          className="search-input"
          placeholder="Search order number or customer…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
      </div>

      <Card padded={false}>
        {orders.isLoading ? (
          <Loading />
        ) : !orders.data?.data.length ? (
          <EmptyState
            title="No orders match this view"
            hint="Try a different status filter or place a new order."
            action={<Link to="/orders/new" className="btn btn-primary">Create order</Link>}
          />
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Warehouse</th>
                  <th>Status</th>
                  <th className="right">Items</th>
                  <th className="right">Total</th>
                  <th className="right">Placed</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {orders.data.data.map((order) => (
                  <tr key={order.id} className="clickable">
                    <td><Link to={`/orders/${order.id}`} className="mono strong">{order.orderNumber}</Link></td>
                    <td>{order.customerName}</td>
                    <td className="muted">{order.warehouseName}</td>
                    <td><StatusBadge status={order.status} /></td>
                    <td className="right mono">{order.items?.length ?? '—'}</td>
                    <td className="right mono strong">{formatMoney(order.totalCents)}</td>
                    <td className="right muted small">{formatDate(order.createdAt)}</td>
                    <td className="right"><Link to={`/orders/${order.id}`} className="link small">Open →</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="pagination">
              <span className="muted small">
                Page {orders.data.pagination.page} of {orders.data.pagination.totalPages} · {orders.data.pagination.total} orders
              </span>
              <div className="row">
                <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page >= orders.data.pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
