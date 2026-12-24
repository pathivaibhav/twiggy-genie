import { useState } from 'react';
import { X } from 'lucide-react';
import { api, setStoredToken } from '../api';
import { ALL_ALLERGENS, CITIES, type Diet, type User } from '../types';

interface AuthModalProps {
  onClose: () => void;
  onAuthenticated: (user: User) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function AuthModal({ onClose, onAuthenticated, onToast }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState(500);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const quickDemo = async (demoEmail: string) => {
    setErrorMsg('');
    setBusy(true);
    try {
      const res = await api.login(demoEmail, 'twiggy123');
      setStoredToken(res.token);
      onAuthenticated(res.user);
      onToast(`Welcome back, ${res.user.name.split(' ')[0]}!`);
      onClose();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Demo login failed';
      setErrorMsg(msg);
      onToast(msg, true);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setBusy(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.signup({
              email,
              password,
              name,
              city,
              address,
              diet,
              allergens,
              budget: Number(budget) || 500,
            });
      setStoredToken(res.token);
      onAuthenticated(res.user);
      onToast(mode === 'login' ? `Signed in as ${res.user.name}` : 'Account created!');
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      setErrorMsg(msg);
      onToast(msg, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay-backdrop center" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2 style={{ fontSize: 22 }}>{mode === 'login' ? 'Welcome to Twiggy Genie' : 'Create your profile'}</h2>
            <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 3 }}>
              Your diet & allergens are enforced in code on every MCP tool call.
            </p>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 7 }}>
              Instant demo accounts
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                type="button"
                id="demo-aarav-btn"
                className="starter-chip"
                onClick={() => quickDemo('aarav@twiggy.in')}
                disabled={busy}
              >
                <span className="starter-chip-label">Aarav · BLR</span>
                <span className="starter-chip-text" style={{ fontSize: 12 }}>Veg · no peanut · has usual</span>
              </button>
              <button
                type="button"
                id="demo-meera-btn"
                className="starter-chip"
                onClick={() => quickDemo('meera@twiggy.in')}
                disabled={busy}
              >
                <span className="starter-chip-label">Meera · MUM</span>
                <span className="starter-chip-text" style={{ fontSize: 12 }}>Jain · no gluten · ₹550</span>
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
            <button
              type="button"
              className={`btn btn-sm ${mode === 'login' ? 'btn-dark' : 'btn-secondary'}`}
              style={{ flex: 1 }}
              onClick={() => setMode('login')}
            >
              Sign in
            </button>
            <button
              type="button"
              className={`btn btn-sm ${mode === 'signup' ? 'btn-dark' : 'btn-secondary'}`}
              style={{ flex: 1 }}
              onClick={() => setMode('signup')}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit}>
            {errorMsg && (
              <div className="guardrail-alert-card danger" style={{ marginBottom: 12, padding: '8px 11px', fontSize: 12.5 }}>
                {errorMsg}
              </div>
            )}
            {mode === 'signup' && (
              <div className="field">
                <label>Full name</label>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Priya Sharma" />
              </div>
            )}

            <div className="field">
              <label>Email</label>
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="you@example.com" />
            </div>

            <div className="field">
              <label>Password</label>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === 'signup' ? 6 : 1} placeholder="••••••••" />
            </div>

            {mode === 'signup' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="field">
                    <label>City</label>
                    <select className="select" value={city} onChange={(e) => setCity(e.target.value)}>
                      {CITIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Default budget (₹)</label>
                    <input className="input" type="number" min={100} value={budget} onChange={(e) => setBudget(Number(e.target.value))} />
                  </div>
                </div>

                <div className="field">
                  <label>Delivery address</label>
                  <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, locality (optional)" />
                </div>

                <div className="field">
                  <label>Dietary preference</label>
                  <select className="select" value={diet} onChange={(e) => setDiet(e.target.value as Diet)}>
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain-friendly</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-vegetarian</option>
                  </select>
                </div>

                <div className="field">
                  <label>Allergens to strictly block</label>
                  <div className="allergen-grid">
                    {ALL_ALLERGENS.map((a) => (
                      <button
                        key={a}
                        type="button"
                        className={`chip-toggle ${allergens.includes(a) ? 'active' : ''}`}
                        onClick={() => toggleAllergen(a)}
                      >
                        {a.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: 6 }} disabled={busy}>
              {mode === 'login' ? 'Sign in' : 'Create account & continue'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
