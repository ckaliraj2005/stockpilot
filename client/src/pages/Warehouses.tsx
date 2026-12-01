import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, formatCompactMoney, type Warehouse } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Card, Field, Loading, Modal, PageHeader, useToast } from '../components/ui';

interface FormState {
  id?: number;
  code: string;
  name: string;
  address: string;
  isActive: boolean;
}

export function WarehousesPage() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const { push } = useToast();
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => api.get<{ data: Warehouse[] }>('/warehouses'),
  });

  const save = useMutation({
    mutationFn: (state: FormState) => {
      const payload = { code: state.code, name: state.name, address: state.address, isActive: state.isActive };
      return state.id ? api.patch(`/warehouses/${state.id}`, payload) : api.post('/warehouses', payload);
    },
    onSuccess: () => {
      setForm(null);
      setError(null);
      push('Warehouse saved');
      void queryClient.invalidateQueries({ queryKey: ['warehouses'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics'] });
    },
    onError: (mutationError) => setError(mutationError instanceof Error ? mutationError.message : 'Save failed'),
  });

  return (
    <div className="stack-lg">
      <PageHeader
        title="Warehouses"
        subtitle="Physical locations that hold stock and fulfil orders"
        actions={
          can('ADMIN', 'MANAGER') && (
            <Button onClick={() => { setError(null); setForm({ code: '', name: '', address: '', isActive: true }); }}>
              + New warehouse
            </Button>
          )
        }
      />

      {warehouses.isLoading ? (
        <Loading />
      ) : (
        <div className="warehouse-grid">
          {(warehouses.data?.data ?? []).map((warehouse) => {
            const available = warehouse.unitsAvailable ?? 0;
            const onHand = warehouse.unitsOnHand ?? 0;
            const reservedPercent = onHand > 0 ? Math.round(((onHand - available) / onHand) * 100) : 0;
            return (
              <Card key={warehouse.id} className="warehouse-card">
                <div className="row-between">
                  <div>
                    <div className="mono small muted">{warehouse.code}</div>
                    <h2 className="warehouse-name">{warehouse.name}</h2>
                    <p className="muted small">{warehouse.address || 'No address on file'}</p>
                  </div>
                  <span className={`pill ${warehouse.isActive ? 'pill-success' : 'pill-muted'}`}>
                    {warehouse.isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>

                <div className="warehouse-stats">
                  <div><span>{onHand.toLocaleString()}</span><small>units on hand</small></div>
                  <div><span>{available.toLocaleString()}</span><small>available</small></div>
                  <div><span>{warehouse.skuCount ?? 0}</span><small>SKUs</small></div>
                  <div><span>{formatCompactMoney(warehouse.inventoryValueCents ?? 0)}</span><small>at cost</small></div>
                </div>

                <div className="utilization">
                  <div className="row-between small muted">
                    <span>Reserved for orders</span>
                    <span>{reservedPercent}%</span>
                  </div>
                  <div className="progress"><span style={{ width: `${reservedPercent}%` }} /></div>
                </div>

                {can('ADMIN', 'MANAGER') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setError(null);
                      setForm({
                        id: warehouse.id,
                        code: warehouse.code,
                        name: warehouse.name,
                        address: warehouse.address,
                        isActive: warehouse.isActive,
                      });
                    }}
                  >
                    Edit warehouse
                  </Button>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={form !== null}
        title={form?.id ? 'Edit warehouse' : 'New warehouse'}
        onClose={() => setForm(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button>
            <Button loading={save.isPending} onClick={() => form && save.mutate(form)}>Save warehouse</Button>
          </>
        }
      >
        {form && (
          <div className="form-grid">
            {error && <div className="span-2"><p className="field-error">{error}</p></div>}
            <Field label="Code" hint="Unique short code, e.g. WH-CENTRAL">
              <input value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })} />
            </Field>
            <Field label="Name">
              <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </Field>
            <Field label="Address" span={2}>
              <input value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} />
            </Field>
            <Field label="Status">
              <select value={form.isActive ? 'active' : 'inactive'} onChange={(event) => setForm({ ...form, isActive: event.target.value === 'active' })}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}
