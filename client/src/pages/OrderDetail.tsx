import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ApiError,
  api,
  formatDate,
  formatMoney,
  type OrderDetail,
  type OrderStatus,
} from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  Alert,
  Button,
  Card,
  Field,
  Loading,
  Modal,
  PageHeader,
  StatusBadge,
  useToast,
} from '../components/ui';

const NEXT_ACTIONS: Record<OrderStatus, string[]> = {
  PENDING_PAYMENT: ['pay', 'cancel'],
  PAID: ['fulfill', 'cancel'],
  FULFILLED: [],
  CANCELLED: [],
  REFUNDED: [],
};

export function OrderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const { push } = useToast();

  const [payOpen, setPayOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [method, setMethod] = useState('CARD');
  const [reason, setReason] = useState('');
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const order = useQuery({
    queryKey: ['order', id],
    queryFn: () => api.get<{ data: OrderDetail }>(`/orders/${id}`),
    enabled: Boolean(id),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['order', id] });
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    void queryClient.invalidateQueries({ queryKey: ['analytics'] });
  };

  const pay = useMutation({
    mutationFn: () => api.post(`/orders/${id}/pay`, { method }),
    onSuccess: () => {
      setPayOpen(false);
      push('Payment captured — stock reservation is now locked in');
      refresh();
    },
    onError: (mutationError) => setError(mutationError instanceof Error ? mutationError.message : 'Payment failed'),
  });

  const fulfill = useMutation({
    mutationFn: () => api.post(`/orders/${id}/fulfill`, {}),
    onSuccess: () => {
      push('Order fulfilled — stock deducted from on-hand');
      refresh();
    },
    onError: (mutationError) => setError(mutationError instanceof Error ? mutationError.message : 'Fulfilment failed'),
  });

  const cancel = useMutation({
    mutationFn: () =>
      api.post<{ data: { refunded: boolean; status: string } }>(
        `/orders/${id}/cancel`,
        { reason, simulatePaymentFailure: simulateFailure },
      ),
    onSuccess: (response) => {
      setCancelOpen(false);
      push(response.data.refunded ? 'Order cancelled and payment refunded' : 'Order cancelled — stock released');
      refresh();
    },
    onError: (mutationError) => {
      const message =
        mutationError instanceof ApiError ? mutationError.message : 'Cancellation failed';
      setError(message);
    },
  });

  if (order.isLoading) return <Loading label="Loading order…" />;
  if (!order.data) return <p className="muted">Order not found.</p>;

  const data = order.data.data;
  const actions = NEXT_ACTIONS[data.status];
  const canOperate = can('ADMIN', 'MANAGER', 'STAFF');
  const canCancel = can('ADMIN', 'MANAGER');
  const activeReservations = data.reservations.filter((reservation) => reservation.status === 'ACTIVE');

  return (
    <div className="stack-lg">
      <PageHeader
        title={data.orderNumber}
        subtitle={`${data.customerName} · ${data.warehouseName} · placed ${formatDate(data.createdAt)}`}
        actions={
          <>
            <Button variant="secondary" onClick={() => navigate('/orders')}>Back to orders</Button>
            {actions.includes('pay') && canOperate && (
              <Button onClick={() => { setError(null); setPayOpen(true); }}>Record payment</Button>
            )}
            {actions.includes('fulfill') && canOperate && (
              <Button variant="success" loading={fulfill.isPending} onClick={() => { setError(null); fulfill.mutate(); }}>
                Fulfil order
              </Button>
            )}
            {actions.includes('cancel') && canCancel && (
              <Button variant="danger" onClick={() => { setError(null); setCancelOpen(true); }}>
                Cancel order
              </Button>
            )}
          </>
        }
      />

      {error && <Alert>{error}</Alert>}

      <div className="detail-grid">
        <div className="stack-lg">
          <Card title="Items" subtitle={`${data.items.length} line items · reservation ${activeReservations.length ? 'held' : 'not held'}`} padded={false}>
            <table className="table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="right">Qty</th>
                  <th className="right">Unit price</th>
                  <th className="right">Line total</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="cell-title">{item.productName}</div>
                      <div className="cell-sub mono">{item.sku}</div>
                    </td>
                    <td className="right mono">{item.quantity}</td>
                    <td className="right mono">{formatMoney(item.unitPriceCents)}</td>
                    <td className="right mono strong">{formatMoney(item.lineTotalCents)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="right muted">Total</td>
                  <td className="right mono strong">{formatMoney(data.totalCents)}</td>
                </tr>
              </tfoot>
            </table>
          </Card>

          <Card title="Status history">
            <ol className="timeline">
              {data.history.map((entry, index) => (
                <li key={index}>
                  <span className="timeline-dot" />
                  <div className="timeline-body">
                    <div className="timeline-title">
                      {entry.fromStatus ? `${entry.fromStatus.replace(/_/g, ' ')} → ` : ''}
                      {entry.toStatus.replace(/_/g, ' ')}
                    </div>
                    <div className="timeline-meta">
                      {formatDate(entry.createdAt)} · {entry.reason}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <aside className="stack-lg">
          <Card title="Summary">
            <dl className="kv">
              <dt>Status</dt>
              <dd><StatusBadge status={data.status} /></dd>
              <dt>Customer</dt>
              <dd>
                <div>{data.customerName}</div>
                <div className="muted small">{data.customerEmail}</div>
                {data.customerGstin && <div className="muted small mono">GSTIN {data.customerGstin}</div>}
                {data.customerShippingAddress && <div className="muted small">{data.customerShippingAddress}</div>}
              </dd>
              <dt>Warehouse</dt>
              <dd>{data.warehouseName}</dd>
              <dt>Subtotal</dt>
              <dd className="mono">{formatMoney(data.subtotalCents)}</dd>
              <dt>Total</dt>
              <dd className="mono strong">{formatMoney(data.totalCents)}</dd>
              {data.notes && (<><dt>Note</dt><dd className="muted">{data.notes}</dd></>)}
            </dl>
          </Card>

          <Card title="Stock reservations">
            {data.reservations.length === 0 ? (
              <p className="muted small">No reservations recorded.</p>
            ) : (
              <ul className="mini-list">
                {data.reservations.map((reservation) => (
                  <li key={reservation.id}>
                    <span className="mono small">{reservation.sku}</span>
                    <span className="muted small">×{reservation.quantity}</span>
                    <StatusBadge status={reservation.status} />
                  </li>
                ))}
              </ul>
            )}
            {activeReservations[0] && (
              <p className="muted small" style={{ marginTop: 12 }}>
                Expires {formatDate(activeReservations[0].expiresAt)} — unpaid orders release their stock automatically.
              </p>
            )}
          </Card>

          <Card title="Payment">
            {data.payment ? (
              <dl className="kv">
                <dt>Amount</dt>
                <dd className="mono">{formatMoney(data.payment.amountCents)}</dd>
                <dt>Method</dt>
                <dd>{data.payment.method.replace(/_/g, ' ')}</dd>
                <dt>Reference</dt>
                <dd className="mono small">{data.payment.transactionRef}</dd>
                <dt>Status</dt>
                <dd><StatusBadge status={data.payment.status} /></dd>
              </dl>
            ) : (
              <p className="muted small">No payment captured yet.</p>
            )}
            {data.refunds.map((refund) => (
              <div key={refund.id} className="refund-note">
                <div className="row-between">
                  <span>Refund</span>
                  <span className="mono">{formatMoney(refund.amountCents)}</span>
                </div>
                <div className="muted small">{refund.reason} · {formatDate(refund.createdAt)}</div>
              </div>
            ))}
          </Card>
        </aside>
      </div>

      <Modal
        open={payOpen}
        title="Record payment"
        subtitle={`Capture ${formatMoney(data.totalCents)} for ${data.orderNumber}`}
        onClose={() => setPayOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPayOpen(false)}>Cancel</Button>
            <Button loading={pay.isPending} onClick={() => pay.mutate()}>Capture payment</Button>
          </>
        }
      >
        <div className="stack">
          <Field label="Payment method">
            <select value={method} onChange={(event) => setMethod(event.target.value)}>
              <option value="CARD">Card</option>
              <option value="BANK_TRANSFER">Bank transfer</option>
              <option value="WALLET">Wallet</option>
              <option value="CASH">Cash</option>
            </select>
          </Field>
          <p className="muted small">
            Payments are simulated by the API but recorded with a unique gateway reference, so refunds and
            reconciliation behave like the real thing.
          </p>
        </div>
      </Modal>

      <Modal
        open={cancelOpen}
        title="Cancel order"
        subtitle={data.status === 'PAID' ? 'A full refund will be issued' : 'Reserved stock will be released'}
        onClose={() => setCancelOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>Keep order</Button>
            <Button
              variant="danger"
              loading={cancel.isPending}
              disabled={cancel.isPending}
              onClick={() => { setError(null); cancel.mutate(); }}
            >
              {data.status === 'PAID' ? 'Cancel & refund' : 'Cancel order'}
            </Button>
          </>
        }
      >
        <div className="stack">
          <Field label="Reason">
            <textarea
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Customer changed their mind…"
            />
          </Field>
          {data.status === 'PAID' && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={simulateFailure}
                onChange={(event) => setSimulateFailure(event.target.checked)}
              />
              <span>Simulate payment-gateway failure (demonstrates atomic rollback)</span>
            </label>
          )}
          <p className="muted small">
            Cancellation runs in one transaction: stock release, refund record and status change all
            succeed or all roll back.
          </p>
        </div>
      </Modal>
    </div>
  );
}

