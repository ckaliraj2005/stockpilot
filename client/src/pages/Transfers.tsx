import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  api,
  formatDate,
  type InventoryRow,
  type Paginated,
  type Product,
  type Transfer,
  type Warehouse,
} from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Loading,
  Modal,
  PageHeader,
  StatusBadge,
  useToast,
} from '../components/ui';

interface Line { productId: number | ''; quantity: number }

export function TransfersPage() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const { push } = useToast();
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detail, setDetail] = useState<Transfer | null>(null);
  const [fromWarehouseId, setFromWarehouseId] = useState<number | ''>('');
  const [toWarehouseId, setToWarehouseId] = useState<number | ''>('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([{ productId: '', quantity: 1 }]);
  const [error, setError] = useState<string | null>(null);

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => api.get<{ data: Warehouse[] }>('/warehouses'),
  });
  const products = useQuery({
    queryKey: ['products'],
    queryFn: () => api.get<{ data: Product[] }>('/products'),
  });
  const sourceStock = useQuery({
    queryKey: ['inventory', 'transfer-source', fromWarehouseId],
    queryFn: () => api.get<{ data: InventoryRow[] }>(`/inventory?warehouseId=${fromWarehouseId}&pageSize=200`),
    enabled: fromWarehouseId !== '',
  });
  const transfers = useQuery({
    queryKey: ['transfers', status],
    queryFn: () => api.get<Paginated<Transfer>>(`/transfers?pageSize=50${status ? `&status=${status}` : ''}`),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['transfers'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    void queryClient.invalidateQueries({ queryKey: ['analytics'] });
    void queryClient.invalidateQueries({ queryKey: ['movements'] });
  };

  const create = useMutation({
    mutationFn: () =>
      api.post('/transfers', {
        fromWarehouseId: Number(fromWarehouseId),
        toWarehouseId: Number(toWarehouseId),
        note,
        items: lines.filter((line) => line.productId !== '').map((line) => ({
          productId: Number(line.productId),
          quantity: line.quantity,
        })),
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setError(null);
      setLines([{ productId: '', quantity: 1 }]);
      push('Transfer dispatched — stock is in transit');
      invalidate();
    },
    onError: (mutationError) => setError(mutationError instanceof Error ? mutationError.message : 'Transfer failed'),
  });

  const complete = useMutation({
    mutationFn: (id: number) => api.post(`/transfers/${id}/complete`, {}),
    onSuccess: () => { push('Transfer received — destination stock credited'); invalidate(); },
    onError: (mutationError) => push(mutationError instanceof Error ? mutationError.message : 'Failed', 'error'),
  });

  const cancel = useMutation({
    mutationFn: (id: number) => api.post(`/transfers/${id}/cancel`, {}),
    onSuccess: () => { push('Transfer cancelled — stock returned to source'); invalidate(); },
    onError: (mutationError) => push(mutationError instanceof Error ? mutationError.message : 'Failed', 'error'),
  });

  async function openDetail(transfer: Transfer) {
    const response = await api.get<{ data: Transfer }>(`/transfers/${transfer.id}`);
    setDetail(response.data);
  }

  const stockMap = new Map((sourceStock.data?.data ?? []).map((row) => [row.productId, row.quantityAvailable]));

  return (
    <div className="stack-lg">
      <PageHeader
        title="Stock transfers"
        subtitle="Two-phase warehouse transfers: dispatch, then receive"
        actions={
          can('ADMIN', 'MANAGER', 'STAFF') && (
            <Button onClick={() => { setError(null); setCreateOpen(true); }}>+ New transfer</Button>
          )
        }
      />

      <div className="toolbar">
        <div className="tabs">
          {['', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED'].map((value) => (
            <button key={value} className={`tab ${status === value ? 'active' : ''}`} onClick={() => setStatus(value)}>
              {value === '' ? 'All' : value.replace('_', ' ').toLowerCase()}
            </button>
          ))}
        </div>
      </div>

      <Card padded={false}>
        {transfers.isLoading ? (
          <Loading />
        ) : !transfers.data?.data.length ? (
          <EmptyState title="No transfers" hint="Create a transfer to rebalance stock between warehouses." />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Transfer</th>
                <th>Route</th>
                <th>Status</th>
                <th>Created</th>
                <th>By</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {transfers.data.data.map((transfer) => (
                <tr key={transfer.id}>
                  <td><button className="link mono strong" onClick={() => void openDetail(transfer)}>{transfer.transferNumber}</button></td>
                  <td>
                    <div className="cell-title">{transfer.fromWarehouseName}</div>
                    <div className="cell-sub">→ {transfer.toWarehouseName}</div>
                  </td>
                  <td><StatusBadge status={transfer.status} /></td>
                  <td className="muted small">{formatDate(transfer.createdAt)}</td>
                  <td className="muted small">{transfer.createdByName ?? '—'}</td>
                  <td className="right">
                    <div className="row end">
                      <button className="link small" onClick={() => void openDetail(transfer)}>Details</button>
                      {transfer.status === 'IN_TRANSIT' && can('ADMIN', 'MANAGER', 'STAFF') && (
                        <Button size="sm" variant="success" loading={complete.isPending} onClick={() => complete.mutate(transfer.id)}>
                          Receive
                        </Button>
                      )}
                      {transfer.status === 'IN_TRANSIT' && can('ADMIN', 'MANAGER') && (
                        <Button size="sm" variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate(transfer.id)}>
                          Cancel
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Modal
        open={createOpen}
        title="New stock transfer"
        subtitle="Stock leaves the source immediately and arrives on receipt"
        onClose={() => setCreateOpen(false)}
        width={680}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              loading={create.isPending}
              disabled={fromWarehouseId === '' || toWarehouseId === '' || fromWarehouseId === toWarehouseId}
              onClick={() => create.mutate()}
            >
              Dispatch transfer
            </Button>
          </>
        }
      >
        <div className="stack">
          {error && <Alert>{error}</Alert>}
          <div className="form-grid">
            <Field label="From warehouse">
              <select value={fromWarehouseId} onChange={(event) => setFromWarehouseId(event.target.value ? Number(event.target.value) : '')}>
                <option value="">Select…</option>
                {(warehouses.data?.data ?? []).map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
                ))}
              </select>
            </Field>
            <Field label="To warehouse">
              <select value={toWarehouseId} onChange={(event) => setToWarehouseId(event.target.value ? Number(event.target.value) : '')}>
                <option value="">Select…</option>
                {(warehouses.data?.data ?? [])
                  .filter((warehouse) => warehouse.id !== fromWarehouseId)
                  .map((warehouse) => (
                    <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
                  ))}
              </select>
            </Field>
            <Field label="Note" span={2}>
              <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Scheduled replenishment" />
            </Field>
          </div>

          <div className="line-list">
            {lines.map((line, index) => (
              <div key={index} className="line-row">
                <select
                  value={line.productId}
                  onChange={(event) =>
                    setLines((current) =>
                      current.map((item, i) =>
                        i === index ? { ...item, productId: event.target.value ? Number(event.target.value) : '' } : item,
                      ),
                    )
                  }
                >
                  <option value="">Select product…</option>
                  {(products.data?.data ?? []).filter((product) => product.isActive).map((product) => {
                    const available = stockMap.get(product.id);
                    return (
                      <option key={product.id} value={product.id}>
                        {product.sku} · {product.name}{available !== undefined ? ` — ${available} available` : ''}
                      </option>
                    );
                  })}
                </select>
                <input
                  type="number"
                  min={1}
                  value={line.quantity}
                  onChange={(event) =>
                    setLines((current) =>
                      current.map((item, i) =>
                        i === index ? { ...item, quantity: Math.max(1, Number(event.target.value) || 1) } : item,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  className="icon-button"
                  disabled={lines.length === 1}
                  onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => setLines((current) => [...current, { productId: '', quantity: 1 }])}>
            + Add product
          </Button>
        </div>
      </Modal>

      <Modal
        open={detail !== null}
        title={detail?.transferNumber ?? 'Transfer'}
        subtitle={detail ? `${detail.fromWarehouseName} → ${detail.toWarehouseName}` : ''}
        onClose={() => setDetail(null)}
        width={600}
      >
        {detail && (
          <div className="stack">
            <div className="row-between">
              <StatusBadge status={detail.status} />
              <span className="muted small">{formatDate(detail.createdAt)}</span>
            </div>
            <table className="table compact">
              <thead>
                <tr><th>Product</th><th className="right">Quantity</th></tr>
              </thead>
              <tbody>
                {(detail.items ?? []).map((item) => (
                  <tr key={item.productId}>
                    <td>
                      <div className="cell-title">{item.productName}</div>
                      <div className="cell-sub mono">{item.sku}</div>
                    </td>
                    <td className="right mono">{item.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {detail.note && <p className="muted small">Note: {detail.note}</p>}
            <p className="muted small">
              Created by {detail.createdByName ?? 'system'}. Dispatched stock is unavailable at both
              warehouses until the transfer is received.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}

