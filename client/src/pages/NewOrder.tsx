import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, api, formatMoney, type InventoryRow, type Order, type Product, type Warehouse } from '../lib/api';
import { Alert, Button, Card, Field, PageHeader, Spinner } from '../components/ui';
import { useToast } from '../components/ui';

interface Line {
  productId: number | '';
  quantity: number;
}

interface Shortage {
  productId: number;
  sku: string;
  productName: string;
  requested: number;
  available: number;
}

export function NewOrderPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { push } = useToast();

  // One key per logical submission. It survives failed attempts so a retry
  // after a network error cannot create a second order.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [warehouseId, setWarehouseId] = useState<number | ''>('');
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [customerShippingAddress, setCustomerShippingAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([{ productId: '', quantity: 1 }]);
  const [error, setError] = useState<string | null>(null);
  const [shortages, setShortages] = useState<Shortage[]>([]);

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => api.get<{ data: Warehouse[] }>('/warehouses'),
  });
  const products = useQuery({
    queryKey: ['products'],
    queryFn: () => api.get<{ data: Product[] }>('/products'),
  });
  const inventory = useQuery({
    queryKey: ['inventory', 'picker', warehouseId],
    queryFn: () => api.get<{ data: InventoryRow[] }>(`/inventory?warehouseId=${warehouseId}&pageSize=200`),
    enabled: warehouseId !== '',
  });

  const availability = useMemo(() => {
    const map = new Map<number, number>();
    for (const row of inventory.data?.data ?? []) map.set(row.productId, row.quantityAvailable);
    return map;
  }, [inventory.data]);

  const productById = useMemo(
    () => new Map((products.data?.data ?? []).map((product) => [product.id, product])),
    [products.data],
  );

  const subtotal = lines.reduce((sum, line) => {
    if (!line.productId) return sum;
    const product = productById.get(Number(line.productId));
    return sum + (product?.unitPriceCents ?? 0) * line.quantity;
  }, 0);

  const createOrder = useMutation({
    mutationFn: () =>
      api.post<{ data: Order }>(
        '/orders',
        {
          warehouseId: Number(warehouseId),
          customer: {
            name: customerName,
            email: customerEmail,
            phone: customerPhone,
            gstin: customerGstin,
            shippingAddress: customerShippingAddress,
          },
          items: lines
            .filter((line) => line.productId !== '')
            .map((line) => ({ productId: Number(line.productId), quantity: Number(line.quantity) })),
          notes,
        },
        { 'Idempotency-Key': idempotencyKey },
      ),
    onSuccess: (response) => {
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics'] });
      push(`Order ${response.data.orderNumber} created and stock reserved`);
      navigate(`/orders/${response.data.id}`);
    },
    onError: (mutationError) => {
      if (mutationError instanceof ApiError) {
        setError(mutationError.message);
        const details = mutationError.details as { shortages?: Shortage[] } | undefined;
        if (details?.shortages) setShortages(details.shortages);
      } else {
        setError('Could not create the order');
      }
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setShortages([]);
    createOrder.mutate();
  }

  return (
    <div className="stack-lg narrow">
      <PageHeader
        title="New order"
        subtitle="Stock is reserved atomically the moment you submit"
        actions={<Link to="/orders" className="btn btn-secondary">Cancel</Link>}
      />

      <form onSubmit={onSubmit} className="stack-lg">
        <Card title="Fulfilment" subtitle="Choose the warehouse that owns the stock">
          <div className="form-grid">
            <Field label="Warehouse">
              <select
                value={warehouseId}
                onChange={(event) => {
                  setWarehouseId(event.target.value ? Number(event.target.value) : '');
                  setLines([{ productId: '', quantity: 1 }]);
                }}
                required
              >
                <option value="">Select a warehouse…</option>
                {(warehouses.data?.data ?? [])
                  .filter((warehouse) => warehouse.isActive)
                  .map((warehouse) => (
                    <option key={warehouse.id} value={warehouse.id}>
                      {warehouse.name} ({warehouse.code})
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Reference note" hint="Optional internal note">
              <input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="e.g. Deepavali silk replenishment" />
            </Field>
          </div>
        </Card>

        <Card title="Customer" subtitle="Existing customers are matched by email">
          <div className="form-grid">
            <Field label="Full name">
              <input value={customerName} onChange={(event) => setCustomerName(event.target.value)} required placeholder="Meenakshi Silks Madurai" />
            </Field>
            <Field label="Email">
              <input type="email" value={customerEmail} onChange={(event) => setCustomerEmail(event.target.value)} required placeholder="accounts@meenakshisilks.test" />
            </Field>
            <Field label="Phone" hint="Optional">
              <input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} placeholder="+91 44 2434 5566" />
            </Field>
            <Field label="GSTIN" hint="Optional — B2B tax invoice">
              <input value={customerGstin} onChange={(event) => setCustomerGstin(event.target.value.toUpperCase())} placeholder="33AAECC3456H1Z1" />
            </Field>
            <Field label="Shipping address" hint="Optional" span={2}>
              <input value={customerShippingAddress} onChange={(event) => setCustomerShippingAddress(event.target.value)} placeholder="No. 7, Ranganathan Street, T. Nagar, Chennai 600017" />
            </Field>
          </div>
        </Card>

        <Card
          title="Line items"
          subtitle={warehouseId === '' ? 'Select a warehouse to see live availability' : 'Availability is checked against this warehouse'}
          actions={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setLines((current) => [...current, { productId: '', quantity: 1 }])}
            >
              + Add line
            </Button>
          }
          padded={false}
        >
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: '46%' }}>Product</th>
                <th className="right" style={{ width: '14%' }}>Available</th>
                <th className="right" style={{ width: '16%' }}>Quantity</th>
                <th className="right">Line total</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const product = line.productId ? productById.get(Number(line.productId)) : undefined;
                const available = line.productId ? availability.get(Number(line.productId)) : undefined;
                return (
                  <tr key={index}>
                    <td>
                      <select
                        value={line.productId}
                        onChange={(event) =>
                          setLines((current) =>
                            current.map((item, i) =>
                              i === index ? { ...item, productId: event.target.value ? Number(event.target.value) : '' } : item,
                            ),
                          )
                        }
                        required
                      >
                        <option value="">Select product…</option>
                        {(products.data?.data ?? [])
                          .filter((candidate) => candidate.isActive)
                          .map((candidate) => (
                            <option key={candidate.id} value={candidate.id}>
                              {candidate.sku} · {candidate.name} — {formatMoney(candidate.unitPriceCents)}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td className="right">
                      {inventory.isLoading ? <Spinner /> : available === undefined ? (
                        <span className="muted">—</span>
                      ) : (
                        <span className={`pill ${available <= 0 ? 'pill-danger' : available < 10 ? 'pill-warning' : 'pill-success'}`}>
                          {available}
                        </span>
                      )}
                    </td>
                    <td className="right">
                      <input
                        type="number"
                        min={1}
                        max={10000}
                        value={line.quantity}
                        className="qty-input"
                        onChange={(event) =>
                          setLines((current) =>
                            current.map((item, i) =>
                              i === index ? { ...item, quantity: Math.max(1, Number(event.target.value) || 1) } : item,
                            ),
                          )
                        }
                      />
                    </td>
                    <td className="right mono">{product ? formatMoney(product.unitPriceCents * line.quantity) : '—'}</td>
                    <td className="right">
                      <button
                        type="button"
                        className="icon-button"
                        disabled={lines.length === 1}
                        onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                        aria-label="Remove line"
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3} className="right muted">Order total</td>
                <td className="right mono strong">{formatMoney(subtotal)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </Card>

        {error && (
          <Alert>
            <strong>{error}</strong>
            {shortages.length > 0 && (
              <ul className="alert-list">
                {shortages.map((shortage) => (
                  <li key={shortage.productId}>
                    {shortage.sku} — requested {shortage.requested}, only {shortage.available} available
                  </li>
                ))}
              </ul>
            )}
          </Alert>
        )}

        <div className="form-footer">
          <span className="muted small mono">Idempotency key · {idempotencyKey.slice(0, 18)}…</span>
          <Button type="submit" loading={createOrder.isPending} disabled={warehouseId === ''}>
            Place order & reserve stock
          </Button>
        </div>
      </form>
    </div>
  );
}
