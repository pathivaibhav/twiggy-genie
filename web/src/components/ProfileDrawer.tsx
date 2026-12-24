import { useState } from 'react';
import { LogOut, ShieldCheck, X } from 'lucide-react';
import { api, setStoredToken } from '../api';
import { ALL_ALLERGENS, CITIES, type Diet, type User } from '../types';

interface ProfileDrawerProps {
  user: User;
  onClose: () => void;
  onUpdated: (user: User) => void;
  onLoggedOut: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function ProfileDrawer({ user, onClose, onUpdated, onLoggedOut, onToast }: ProfileDrawerProps) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);
  const [saving, setSaving] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await api.updateProfile({ name, city, address, diet, allergens, budget: Number(budget) || 500 });
      onUpdated(res.user);
      onToast('Safety profile updated');
      onClose();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Update failed', true);
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setStoredToken(null);
    onLoggedOut();
    onClose();
  };

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="drawer" style={{ width: 'min(420px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <h2 style={{ fontSize: 22 }}>Your Safety Profile</h2>
            <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 2 }}>{user.email}</p>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="drawer-body">
          <div className="badge badge-veg" style={{ marginBottom: 16 }}>
            <ShieldCheck size={13} />
            Guardrails enforced in server code &amp; MCP
          </div>

          <div className="field">
            <label>Name</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          <div className="field">
            <label>City</label>
            <select className="select" value={city} onChange={(e) => setCity(e.target.value)}>
              {CITIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Delivery address</label>
            <textarea className="input" rows={2} value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>

          <div className="field">
            <label>Dietary rule</label>
            <select className="select" value={diet} onChange={(e) => setDiet(e.target.value as Diet)}>
              <option value="veg">Vegetarian (veg dishes only)</option>
              <option value="jain">Jain-friendly only</option>
              <option value="eggetarian">Eggetarian (veg + egg)</option>
              <option value="nonveg">Non-vegetarian (all dishes)</option>
            </select>
          </div>

          <div className="field">
            <label>Hard-blocked allergens</label>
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

          <div className="field">
            <label>Default budget (₹)</label>
            <input className="input" type="number" min={100} value={budget} onChange={(e) => setBudget(Number(e.target.value))} />
          </div>

          <button className="btn btn-primary" style={{ width: '100%', marginTop: 8 }} onClick={handleSave} disabled={saving}>
            Save profile
          </button>

          <button className="btn btn-ghost" style={{ width: '100%', marginTop: 10 }} onClick={handleLogout}>
            <LogOut size={14} />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
