import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, formatDate, type Role, type User } from '../lib/api';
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

export function UsersPage() {
  const { user, can } = useAuth();
  const queryClient = useQueryClient();
  const { push } = useToast();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('STAFF');
  const [error, setError] = useState<string | null>(null);

  const users = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<{ data: User[] }>('/auth/users'),
  });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['users'] });

  const invite = useMutation({
    mutationFn: () => api.register({ fullName, email, password, role }),
    onSuccess: () => {
      setInviteOpen(false);
      setFullName(''); setEmail(''); setPassword(''); setRole('STAFF');
      push('Team member invited');
      invalidate();
    },
    onError: (mutationError) => setError(mutationError instanceof Error ? mutationError.message : 'Invite failed'),
  });

  const update = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Parameters<typeof api.updateUser>[1] }) => api.updateUser(id, body),
    onSuccess: () => { push('User updated'); invalidate(); },
    onError: (mutationError) => push(mutationError instanceof Error ? mutationError.message : 'Update failed', 'error'),
  });

  const isAdmin = can('ADMIN');

  return (
    <div className="stack-lg">
      <PageHeader
        title="Team & access"
        subtitle="Role-based access control is enforced by the API on every request"
        actions={isAdmin && <Button onClick={() => { setError(null); setInviteOpen(true); }}>+ Invite member</Button>}
      />

      <div className="role-grid">
        {[
          { role: 'ADMIN', text: 'Everything, including team management and destructive actions.' },
          { role: 'MANAGER', text: 'Catalogue, stock, transfers, orders, cancellations and refunds.' },
          { role: 'STAFF', text: 'Place and fulfil orders, adjust stock, move stock between warehouses.' },
          { role: 'VIEWER', text: 'Read-only access to orders, inventory and analytics.' },
        ].map((item) => (
          <div key={item.role} className="role-card">
            <StatusBadge status={item.role} />
            <p>{item.text}</p>
          </div>
        ))}
      </div>

      <Card padded={false}>
        {users.isLoading ? (
          <Loading />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th>Status</th>
                <th>Joined</th>
                {isAdmin && <th className="right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {(users.data?.data ?? []).map((member) => (
                <tr key={member.id}>
                  <td>
                    <div className="cell-title">{member.fullName} {member.id === user?.id && <span className="muted small">(you)</span>}</div>
                    <div className="cell-sub">{member.email}</div>
                  </td>
                  <td>
                    {isAdmin && member.id !== user?.id ? (
                      <select
                        value={member.role}
                        className="select-compact"
                        onChange={(event) => update.mutate({ id: member.id, body: { role: event.target.value as Role } })}
                      >
                        <option value="ADMIN">Admin</option>
                        <option value="MANAGER">Manager</option>
                        <option value="STAFF">Staff</option>
                        <option value="VIEWER">Viewer</option>
                      </select>
                    ) : (
                      <StatusBadge status={member.role} />
                    )}
                  </td>
                  <td>
                    <span className={`pill ${member.isActive === false ? 'pill-danger' : 'pill-success'}`}>
                      {member.isActive === false ? 'Disabled' : 'Active'}
                    </span>
                  </td>
                  <td className="muted small">{formatDate(member.createdAt)}</td>
                  {isAdmin && (
                    <td className="right">
                      {member.id !== user?.id && (
                        <button
                          className="link small"
                          onClick={() => update.mutate({ id: member.id, body: { isActive: member.isActive === false } })}
                        >
                          {member.isActive === false ? 'Reactivate' : 'Deactivate'}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Modal
        open={inviteOpen}
        title="Invite team member"
        subtitle="Passwords must be at least 8 characters"
        onClose={() => setInviteOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setInviteOpen(false)}>Cancel</Button>
            <Button loading={invite.isPending} onClick={() => { setError(null); invite.mutate(); }}>Create account</Button>
          </>
        }
      >
        <div className="form-grid">
          {error && <div className="span-2"><Alert>{error}</Alert></div>}
          <Field label="Full name">
            <input value={fullName} onChange={(event) => setFullName(event.target.value)} />
          </Field>
          <Field label="Email">
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
          <Field label="Temporary password">
            <input type="text" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="min. 8 characters" />
          </Field>
          <Field label="Role">
            <select value={role} onChange={(event) => setRole(event.target.value as Role)}>
              <option value="ADMIN">Admin</option>
              <option value="MANAGER">Manager</option>
              <option value="STAFF">Staff</option>
              <option value="VIEWER">Viewer</option>
            </select>
          </Field>
        </div>
      </Modal>
    </div>
  );
}
