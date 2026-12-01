import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Alert, Button } from '../components/ui';

const DEMO_ACCOUNTS = [
  { role: 'Admin', email: 'admin@stockpilot.dev', password: 'Admin123!', hint: 'Full access' },
  { role: 'Manager', email: 'manager@stockpilot.dev', password: 'Manager123!', hint: 'Operate + refunds' },
  { role: 'Staff', email: 'staff@stockpilot.dev', password: 'Staff123!', hint: 'Orders + stock' },
  { role: 'Viewer', email: 'viewer@stockpilot.dev', password: 'Viewer123!', hint: 'Read only' },
];

export function LoginPage() {
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('admin@stockpilot.dev');
  const [password, setPassword] = useState('Admin123!');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) navigate('/', { replace: true });
  }, [user, navigate]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
      navigate('/', { replace: true });
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-shell">
      <aside className="login-aside">
        <div className="brand brand-light">
          <div className="brand-mark">SP</div>
          <div>
            <div className="brand-name">StockPilot</div>
            <div className="brand-sub">Inventory OS</div>
          </div>
        </div>
        <div className="login-pitch">
          <h1>Inventory that behaves like a real business.</h1>
          <p>
            Multi-warehouse stock, atomic reservations, idempotent ordering and refunds —
            engineered so the last unit can never be sold twice.
          </p>
          <ul className="login-features">
            <li><span>01</span> Row-level locking prevents oversell under load</li>
            <li><span>02</span> Idempotency keys stop duplicate submissions</li>
            <li><span>03</span> Reservation TTL returns abandoned stock</li>
            <li><span>04</span> Every unit is traceable in the ledger</li>
          </ul>
        </div>
        <p className="login-footnote">Built with React, Express, TypeScript & PostgreSQL</p>
      </aside>

      <main className="login-main">
        <div className="login-card">
          <h2>Sign in</h2>
          <p className="muted">Use a demo account or your own credentials.</p>
          <form onSubmit={onSubmit} className="stack">
            <label className="field">
              <span className="field-label">Email</span>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoComplete="username"
              />
            </label>
            <label className="field">
              <span className="field-label">Password</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                autoComplete="current-password"
              />
            </label>
            {error && <Alert>{error}</Alert>}
            <Button type="submit" loading={busy} className="btn-block">
              Sign in
            </Button>
          </form>

          <div className="demo-grid">
            {DEMO_ACCOUNTS.map((account) => (
              <button
                key={account.email}
                type="button"
                className="demo-account"
                onClick={() => {
                  setEmail(account.email);
                  setPassword(account.password);
                  setError(null);
                }}
              >
                <strong>{account.role}</strong>
                <span>{account.hint}</span>
              </button>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
