import { useEffect, useState } from 'react';
import { Clock, Search, ShieldAlert, Star } from 'lucide-react';
import { api } from '../api';
import { CITIES, type Cart, type Restaurant, type User } from '../types';
import { MenuDrawer } from '../components/MenuDrawer';

const CUISINES = [
  'All',
  'South Indian',
  'North Indian',
  'Biryani',
  'Street Food',
  'Chinese',
  'Healthy',
  'Seafood',
  'Desserts',
];

export function ExplorePage({
  user,
  onCartChange,
  onGroupCreated,
  onOpenAuth,
  onToast,
}: {
  user: User | null;
  onCartChange: (cart: Cart) => void;
  onGroupCreated: (code: string) => void;
  onOpenAuth: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}) {
  const [city, setCity] = useState<string>(user?.city || 'Bengaluru');
  const [cuisine, setCuisine] = useState('All');
  const [query, setQuery] = useState('');
  const [openOnly, setOpenOnly] = useState(false);
  const [vegOnly, setVegOnly] = useState(false);
  const [jainOnly, setJainOnly] = useState(false);
  const [maxEta, setMaxEta] = useState<string>('');
  const [sort, setSort] = useState<'relevance' | 'rating' | 'eta' | 'price_low'>('rating');
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [secNote, setSecNote] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [selectedRestId, setSelectedRestId] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    api
      .restaurants({
        city,
        cuisine: cuisine === 'All' ? undefined : cuisine,
        q: query || undefined,
        open_only: openOnly,
        veg: vegOnly,
        jain: jainOnly,
        max_eta: maxEta ? Number(maxEta) : undefined,
        sort,
      })
      .then((res) => {
        setRestaurants(res.restaurants);
        setSecNote(res.security_note);
      })
      .catch((e) => onToast(e instanceof Error ? e.message : 'Failed to load restaurants', true))
      .finally(() => setLoading(false));
  }, [city, cuisine, query, openOnly, vegOnly, jainOnly, maxEta, sort, user?.id, user?.diet]);

  return (
    <div className="page-container">
      <div className="explore-header">
        <div>
          <h1>Explore kitchens in {city === 'all' ? 'India' : city}</h1>
          <p style={{ color: 'var(--ink-secondary)', marginTop: 4 }}>
            120 restaurants · 3,000 dishes with live Haversine delivery ETAs and profile safety filtering.
          </p>
        </div>
        <span className="badge badge-neutral mono">{restaurants.length} matching</span>
      </div>

      {secNote && (
        <div className="guardrail-alert-card" style={{ maxWidth: '100%', marginBottom: 14 }}>
          <ShieldAlert size={17} style={{ flexShrink: 0 }} />
          <div>
            <strong>Injection Shield Active:</strong> {secNote}
          </div>
        </div>
      )}

      <div className="filter-bar">
        <div className="search-input-wrap">
          <Search size={15} />
          <input
            className="input search-input"
            placeholder="Search dosa, biryani, R007, chaat…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <select className="select" value={city} onChange={(e) => setCity(e.target.value)} aria-label="City">
          <option value="all">All 6 cities</option>
          {CITIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>

        <select className="select" value={maxEta} onChange={(e) => setMaxEta(e.target.value)} aria-label="Max ETA">
          <option value="">Any ETA</option>
          <option value="25">Under 25 min</option>
          <option value="30">Under 30 min</option>
          <option value="40">Under 40 min</option>
        </select>

        <select className="select" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort by">
          <option value="rating">Top rated</option>
          <option value="eta">Fastest ETA</option>
          <option value="price_low">Lowest price</option>
        </select>

        <button className={`chip-toggle ${openOnly ? 'active' : ''}`} onClick={() => setOpenOnly((o) => !o)}>
          Open now
        </button>
        <button className={`chip-toggle ${vegOnly ? 'active' : ''}`} onClick={() => setVegOnly((o) => !o)}>
          Veg
        </button>
        <button className={`chip-toggle ${jainOnly ? 'active' : ''}`} onClick={() => setJainOnly((o) => !o)}>
          Jain
        </button>
      </div>

      <div className="cuisine-strip">
        {CUISINES.map((c) => (
          <button
            key={c}
            className={`chip-toggle ${cuisine === c ? 'active' : ''}`}
            onClick={() => setCuisine(c)}
          >
            {c}
          </button>
        ))}
      </div>

      {loading ? (
        <p style={{ color: 'var(--ink-muted)', padding: '32px 0' }}>Loading kitchens…</p>
      ) : restaurants.length === 0 ? (
        <div className="panel" style={{ textAlign: 'center', padding: 48 }}>
          <h3>No matching kitchens</h3>
          <p style={{ color: 'var(--ink-muted)', marginTop: 6 }}>Try loosening your ETA or cuisine filter.</p>
        </div>
      ) : (
        <div className="restaurant-grid">
          {restaurants.map((r) => (
            <button
              key={r.id}
              className={`restaurant-card ${!r.is_open ? 'closed' : ''}`}
              onClick={() => setSelectedRestId(r.id)}
            >
              <div className="restaurant-photo">
                <img src={r.image_url} alt={`${r.name} — ${r.cuisine}`} loading="lazy" />
                <span className="restaurant-eta-pill tabular">
                  <Clock size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                  {r.is_open ? `${r.eta_minutes} min` : 'Closed'}
                </span>
                {r.injection_detected && (
                  <span
                    className="badge badge-amber"
                    style={{ position: 'absolute', top: 10, right: 10, fontSize: 10.5 }}
                  >
                    <ShieldAlert size={11} /> Sanitized
                  </span>
                )}
              </div>
              <div className="restaurant-body">
                <div className="restaurant-title-row">
                  <span className="restaurant-name">{r.name}</span>
                  <span className="rating-pill tabular">
                    <Star size={11} fill="currentColor" /> {r.rating}
                  </span>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  {r.cuisine} · {r.city} · <span className="mono">{r.id}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, fontSize: 12, color: 'var(--ink-muted)' }}>
                  <span className="tabular">From ₹{r.min_price} · {r.distance_km} km</span>
                  <span>{r.matching_dish_count} safe dishes</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {selectedRestId && (
        <MenuDrawer
          restaurantId={selectedRestId}
          user={user}
          onClose={() => setSelectedRestId(null)}
          onCartChange={onCartChange}
          onGroupCreated={onGroupCreated}
          onOpenAuth={onOpenAuth}
          onToast={onToast}
        />
      )}
    </div>
  );
}
