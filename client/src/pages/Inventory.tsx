import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  api,
  formatDate,
  formatMoney,
  type InventoryRow,
  type Movement,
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

interface AdjustState {
  productId: number;
  warehouseId: number;
  label: string;
  quantityDelta: string;
  type: 'RECEIPT' | 'ADJUSTMENT' | 'RETURN';
  note: string;
}

export function InventoryPage() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const { push } = useToast();
  const [warehouseId, setWarehouseId] = useState('');
  const [search, setSearch] = useState('');
  const [lowStock, setLowStock] = useState(false);
  const [adjust, setAdjust] = useState<AdjustState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => api.get<{ data: Warehouse[] }>('/warehouses'),
  });

  const inventory = useQuery({
    queryKey: ['inventory', warehouseId, search, lowStock],
    queryFn: () =>
      api.get<{ data: InventoryRow[] }>(
        `/inventory?pageSize=200${warehouseId ? `&warehouseId=${warehouseId}` : ''}${
          search ? `&search=${encodeURIComponent(search)}` : ''
        }${lowStock ? '&lowStock=true' : ''}`,
      ),
  });

  const movements = useQuery({
    queryKey: ['movements', warehouseId],
    queryFn: () =>
      api.get<{ data: Movement[] }>(`/inventory/movements?limit=20${warehouseId ? `&warehouseId=${warehouseId}` : ''}`),
  });

  const submit = useMutation({
    mutationFn: (state: AdjustState) =>
      api.post('/inventory/adjustments', {
        productId: state.productId,
        warehouseId: state.warehouseId,
        quantityDelta: Number(state.quantityDelta),
        type: state.type,
        note: state.note,
      }),
    onSuccess: () => {
      setAdjust(null);
      setError(null);
      push('Stock adjusted');
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: ['movements'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics'] });
    },
    onError: (mutationError) => setError(mutationError instanceof Error ? mutationError.message : 'Adjustment failed'),
  });

  const rows = inventory.data?.data ?? [];
  const totals = {
    onHand: rows.reduce((sum, row) => sum + row.quantityOnHand, 0),
    reserved: rows.reduce((sum, row) => sum + row.quantityReserved, 0),
    value: rows.reduce((sum, row) => sum + row.stockValueCents, 0),
  };

  return (
    <div className="stack-lg">
      <PageHeader
        title="Inventory"
        subtitle={`${totals.onHand.toLocaleString()} units on hand · ${totals.reserved.toLocaleString()} reserved · ${formatMoney(totals.value)} at cost`}
      />

      <div className="toolbar">
        <select value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)} className="select-compact">
          <option value="">All warehouses</option>
          {(warehouses.data?.data ?? []).map((warehouse) => (
            <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
          ))}
        </select>
        <input
          className="search-input"
          placeholder="Search product or SKU…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <label className="checkbox">
          <input type="checkbox" checked={lowStock} onChange={(event) => setLowStock(event.target.checked)} />
          <span>Low stock only</span>
        </label>
      </div>

      <Card padded={false}>
        {inventory.isLoading ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState title="No stock records" hint="Adjust stock or change your filters." />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Warehouse</th>
                <th className="right">On hand</th>
                <th className="right">Reserved</th>
                <th className="right">Available</th>
                <th className="right">Reorder at</th>
                <th className="right">Value</th>
                <th>Updated</th>
                {can('ADMIN', 'MANAGER', 'STAFF') && <th />}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div className="cell-title">{row.productName}</div>
                    <div className="cell-sub mono">{row.sku}</div>
                  </td>
                  <td className="muted">{row.warehouseCode}</td>
                  <td className="right mono">{row.quantityOnHand}</td>
                  <td className="right mono">
                    {row.quantityReserved > 0 ? <span className="pill pill-purple">{row.quantityReserved}</span> : <span className="muted">0</span>}
                  </td>
                  <td className="right">
                    <span className={`pill ${row.quantityAvailable <= 0 ? 'pill-danger' : row.quantityAvailable <= row.reorderLevel ? 'pill-warning' : 'pill-success'}`}>
                      {row.quantityAvailable}
                    </span>
                  </td>
                  <td className="right muted">{row.reorderLevel}</td>
                  <td className="right mono muted">{formatMoney(row.stockValueCents)}</td>
                  <td className="muted small">{formatDate(row.updatedAt)}</td>
                  {can('ADMIN', 'MANAGER', 'STAFF') && (
                    <td className="right">
                      <button
                        className="link small"
                        onClick={() => {
                          setError(null);
                          setAdjust({
                            productId: row.productId,
                            warehouseId: row.warehouseId,
                            label: `${row.sku} · ${row.productName} · ${row.warehouseName}`,
                            quantityDelta: '1',
                            type: 'RECEIPT',
                            note: '',
                          });
                        }}
                      >
                        Adjust
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Stock ledger" subtitle="Most recent movements — every change is immutable and attributed">
        {movements.isLoading ? (
          <Loading />
        ) : (
          <div className="ledger">
            {(movements.data?.data ?? []).map((movement) => (
              <div key={movement.id} className="ledger-row">
                <StatusBadge status={movement.type} />
                <div className="ledger-main">
                  <div className="ledger-title">
                    <span className="mono small">{movement.sku}</span>
                    <span className="muted"> · {movement.warehouseName}</span>
                  </div>
                  <div className="ledger-note">{movement.note || movement.referenceType}</div>
                </div>
                <div className="ledger-delta">
                  {movement.quantityDelta !== 0 && (
                    <span className={movement.quantityDelta > 0 ? 'delta-up' : 'delta-down'}>
                      {movement.quantityDelta > 0 ? '+' : ''}{movement.quantityDelta}
                    </span>
                  )}
                  {movement.reservedDelta !== 0 && (
                    <span className="muted small"> ({movement.reservedDelta > 0 ? '+' : ''}{movement.reservedDelta} reserved)</span>
                  )}
                </div>
                <span className="muted small ledger-time">{formatDate(movement.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal
        open={adjust !== null}
        title="Adjust stock"
        subtitle={adjust?.label}
        onClose={() => setAdjust(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdjust(null)}>Cancel</Button>
            <Button loading={submit.isPending} onClick={() => adjust && submit.mutate(adjust)}>Apply adjustment</Button>
          </>
        }
      >
        {adjust && (
          <div className="stack">
            {error && <Alert>{error}</Alert>}
            <Field label="Movement type">
              <select value={adjust.type} onChange={(event) => setAdjust({ ...adjust, type: event.target.value as AdjustState['type'] })}>
                <option value="RECEIPT">Receipt (supplier delivery)</option>
                <option value="ADJUSTMENT">Adjustment (cycle count)</option>
                <option value="RETURN">Return (customer)</option>
              </select>
            </Field>
            <Field label="Quantity delta" hint="Positive adds stock, negative removes it. Cannot uncover reserved units.">
              <input
                type="number"
                value={adjust.quantityDelta}
                onChange={(event) => setAdjust({ ...adjust, quantityDelta: event.target.value })}
              />
            </Field>
            <Field label="Note">
              <input value={adjust.note} onChange={(event) => setAdjust({ ...adjust, note: event.target.value })} placeholder="PO-1042 / reason" />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}
