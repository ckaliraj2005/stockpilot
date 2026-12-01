import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, formatMoney, type Product } from '../lib/api';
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
  useToast,
} from '../components/ui';

interface FormState {
  id?: number;
  sku: string;
  name: string;
  description: string;
  price: string;
  cost: string;
  reorderLevel: string;
  isActive: boolean;
}

const EMPTY: FormState = {
  sku: '', name: '', description: '', price: '0.00', cost: '0.00', reorderLevel: '0', isActive: true,
};

export function ProductsPage() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const { push } = useToast();
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const products = useQuery({
    queryKey: ['products', search, showInactive],
    queryFn: () =>
      api.get<{ data: Product[] }>(
        `/products?activeOnly=${showInactive ? 'false' : 'true'}${search ? `&search=${encodeURIComponent(search)}` : ''}`,
      ),
  });

  const save = useMutation({
    mutationFn: (state: FormState) => {
      const payload = {
        sku: state.sku,
        name: state.name,
        description: state.description,
        unitPriceCents: Math.round(Number(state.price) * 100),
        costPriceCents: Math.round(Number(state.cost) * 100),
        reorderLevel: Number(state.reorderLevel),
        isActive: state.isActive,
      };
      return state.id
        ? api.patch(`/products/${state.id}`, payload)
        : api.post('/products', payload);
    },
    onSuccess: () => {
      setForm(null);
      setError(null);
      push('Product saved');
      void queryClient.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (mutationError) => setError(mutationError instanceof Error ? mutationError.message : 'Save failed'),
  });

  const rows = products.data?.data ?? [];
  const totals = useMemo(
    () => ({
      skus: rows.length,
      onHand: rows.reduce((sum, product) => sum + (product.totalOnHand ?? 0), 0),
      available: rows.reduce((sum, product) => sum + (product.totalAvailable ?? 0), 0),
    }),
    [rows],
  );

  return (
    <div className="stack-lg">
      <PageHeader
        title="Products"
        subtitle={`${totals.skus} SKUs · ${totals.available.toLocaleString()} units available of ${totals.onHand.toLocaleString()} on hand`}
        actions={
          can('ADMIN', 'MANAGER') && (
            <Button onClick={() => { setForm({ ...EMPTY }); setError(null); }}>+ New product</Button>
          )
        }
      />

      <div className="toolbar">
        <input
          className="search-input"
          placeholder="Search by SKU or name…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <label className="checkbox">
          <input type="checkbox" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} />
          <span>Show inactive</span>
        </label>
      </div>

      <Card padded={false}>
        {products.isLoading ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState title="No products yet" hint="Add your first SKU to start tracking stock." />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Product</th>
                <th>SKU</th>
                <th className="right">Price</th>
                <th className="right">Cost</th>
                <th className="right">On hand</th>
                <th className="right">Available</th>
                <th className="right">Reorder at</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((product) => (
                <tr key={product.id}>
                  <td>
                    <div className="cell-title">{product.name}</div>
                    {product.hsnCode && (
                      <div className="cell-sub mono">
                        HSN {product.hsnCode} · GST {product.gstRatePercent ?? 0}% · Wholesale{' '}
                        {formatMoney(product.wholesalePriceCents ?? 0)}
                      </div>
                    )}
                    {product.description && <div className="cell-sub">{product.description}</div>}
                  </td>
                  <td className="mono small">{product.sku}</td>
                  <td className="right mono">{formatMoney(product.unitPriceCents)}</td>
                  <td className="right mono muted">{formatMoney(product.costPriceCents)}</td>
                  <td className="right mono">{product.totalOnHand ?? 0}</td>
                  <td className="right">
                    <span className={`pill ${(product.totalAvailable ?? 0) <= product.reorderLevel ? 'pill-warning' : 'pill-success'}`}>
                      {product.totalAvailable ?? 0}
                    </span>
                  </td>
                  <td className="right muted">{product.reorderLevel}</td>
                  <td>
                    <span className={`pill ${product.isActive ? 'pill-success' : 'pill-muted'}`}>
                      {product.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="right">
                    {can('ADMIN', 'MANAGER') && (
                      <button
                        className="link small"
                        onClick={() => {
                          setError(null);
                          setForm({
                            id: product.id,
                            sku: product.sku,
                            name: product.name,
                            description: product.description,
                            price: (product.unitPriceCents / 100).toFixed(2),
                            cost: (product.costPriceCents / 100).toFixed(2),
                            reorderLevel: String(product.reorderLevel),
                            isActive: product.isActive,
                          });
                        }}
                      >
                        Edit
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Modal
        open={form !== null}
        title={form?.id ? 'Edit product' : 'New product'}
        subtitle="Prices are stored as integer cents"
        onClose={() => setForm(null)}
        width={620}
        footer={
          <>
            <Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button>
            <Button loading={save.isPending} onClick={() => form && save.mutate(form)}>Save product</Button>
          </>
        }
      >
        {form && (
          <div className="form-grid">
            {error && <div className="span-2"><Alert>{error}</Alert></div>}
            <Field label="SKU" hint="Letters, numbers, dot, dash, underscore">
              <input value={form.sku} onChange={(event) => setForm({ ...form, sku: event.target.value.toUpperCase() })} />
            </Field>
            <Field label="Name">
              <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </Field>
            <Field label="Sell price (USD)">
              <input type="number" min="0" step="0.01" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} />
            </Field>
            <Field label="Cost price (USD)">
              <input type="number" min="0" step="0.01" value={form.cost} onChange={(event) => setForm({ ...form, cost: event.target.value })} />
            </Field>
            <Field label="Reorder level" hint="Triggers low-stock alerts">
              <input type="number" min="0" value={form.reorderLevel} onChange={(event) => setForm({ ...form, reorderLevel: event.target.value })} />
            </Field>
            <Field label="Status">
              <select value={form.isActive ? 'active' : 'inactive'} onChange={(event) => setForm({ ...form, isActive: event.target.value === 'active' })}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </Field>
            <Field label="Description" span={2}>
              <textarea rows={3} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}
