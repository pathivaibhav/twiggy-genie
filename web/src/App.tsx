import { useEffect, useState } from 'react';
import { api, getStoredToken } from './api';
import type { Cart, OrderRecord, User, UsualOrder, WeatherContext } from './types';
import { TopNav, type NavTab } from './components/TopNav';
import { AuthModal } from './components/AuthModal';
import { ProfileDrawer } from './components/ProfileDrawer';
import { LiveCartPanel } from './components/LiveCartPanel';
import { GeniePage } from './pages/GeniePage';
import { ExplorePage } from './pages/ExplorePage';
import { OrdersPage } from './pages/OrdersPage';
import { GroupOrderPage } from './pages/GroupOrderPage';
import { McpLabPage } from './pages/McpLabPage';
import { X } from 'lucide-react';

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('genie');
  const [user, setUser] = useState<User | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [context, setContext] = useState<WeatherContext | null>(null);
  const [usual, setUsual] = useState<UsualOrder | null>(null);
  const [providerLabel, setProviderLabel] = useState('local-mcp');
  const [showAuth, setShowAuth] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showMobileCart, setShowMobileCart] = useState(false);
  const [groupCode, setGroupCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('group');
  });
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);

  const showToast = (msg: string, error = false) => {
    setToast({ msg, error });
    setTimeout(() => {
      setToast((curr) => (curr?.msg === msg ? null : curr));
    }, 3200);
  };

  const hydrateUser = async () => {
    if (!getStoredToken()) {
      const m = await api.meta().catch(() => null);
      if (m) {
        setContext(m.context);
        setProviderLabel(m.provider.name === 'local' ? 'local-mcp' : m.provider.model);
      }
      return;
    }
    try {
      const [me, cartData, meta] = await Promise.all([api.me(), api.cart(), api.meta()]);
      setUser(me.user);
      setUsual(me.usual);
      setContext(me.context);
      setCart(cartData);
      setProviderLabel(meta.provider.name === 'local' ? 'local-mcp' : meta.provider.model);
    } catch {
      setUser(null);
      setCart(null);
    }
  };

  useEffect(() => {
    hydrateUser();
  }, []);

  const handleAuthenticated = async (u: User) => {
    setUser(u);
    const [me, cartData] = await Promise.all([api.me(), api.cart()]);
    setUsual(me.usual);
    setContext(me.context);
    setCart(cartData);
  };

  const handleOrderPlaced = (_order: OrderRecord) => {
    api.me().then((me) => setUsual(me.usual)).catch(() => {});
  };

  const handleGroupCreated = (code: string) => {
    setGroupCode(code);
    window.history.replaceState({}, '', `?group=${code}`);
  };

  const closeGroup = () => {
    setGroupCode(null);
    window.history.replaceState({}, '', window.location.pathname);
  };

  return (
    <div className="app-shell">
      <TopNav
        activeTab={activeTab}
        onTabChange={(t) => {
          closeGroup();
          setActiveTab(t);
        }}
        user={user}
        context={context}
        cartCount={cart?.item_count || 0}
        onOpenAuth={() => setShowAuth(true)}
        onOpenProfile={() => setShowProfile(true)}
        onOpenMobileCart={() => setShowMobileCart(true)}
      />

      {groupCode ? (
        <GroupOrderPage
          code={groupCode}
          user={user}
          onBack={closeGroup}
          onCartChange={setCart}
          onOpenAuth={() => setShowAuth(true)}
          onToast={showToast}
        />
      ) : activeTab === 'genie' ? (
        <GeniePage
          user={user}
          cart={cart}
          context={context}
          usual={usual}
          providerLabel={providerLabel}
          onCartChange={setCart}
          onOrderPlaced={handleOrderPlaced}
          onGroupCreated={handleGroupCreated}
          onOpenAuth={() => setShowAuth(true)}
          onToast={showToast}
        />
      ) : activeTab === 'explore' ? (
        <ExplorePage
          user={user}
          onCartChange={setCart}
          onGroupCreated={handleGroupCreated}
          onOpenAuth={() => setShowAuth(true)}
          onToast={showToast}
        />
      ) : activeTab === 'orders' ? (
        <OrdersPage
          user={user}
          onCartChange={setCart}
          onOpenAuth={() => setShowAuth(true)}
          onGoGenie={() => setActiveTab('genie')}
          onToast={showToast}
        />
      ) : (
        <McpLabPage onToast={showToast} />
      )}

      {showAuth && (
        <AuthModal
          onClose={() => setShowAuth(false)}
          onAuthenticated={handleAuthenticated}
          onToast={showToast}
        />
      )}

      {showProfile && user && (
        <ProfileDrawer
          user={user}
          onClose={() => setShowProfile(false)}
          onUpdated={async (u) => {
            setUser(u);
            const [me, c] = await Promise.all([api.me(), api.cart()]);
            setContext(me.context);
            setCart(c);
          }}
          onLoggedOut={() => {
            setUser(null);
            setCart(null);
            setUsual(null);
            showToast('Signed out');
          }}
          onToast={showToast}
        />
      )}

      {showMobileCart && (
        <div className="overlay-backdrop" onClick={() => setShowMobileCart(false)}>
          <div className="drawer" style={{ width: 'min(390px, 100%)', background: 'var(--bg-canvas)' }} onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head">
              <h3>Your Order</h3>
              <button className="icon-btn" onClick={() => setShowMobileCart(false)}>
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: 14, overflowY: 'auto' }}>
              <LiveCartPanel
                cart={cart}
                user={user}
                onCartChange={setCart}
                onOrderPlaced={(o) => {
                  handleOrderPlaced(o);
                  setShowMobileCart(false);
                  setActiveTab('orders');
                }}
                onGroupCreated={(code) => {
                  setShowMobileCart(false);
                  handleGroupCreated(code);
                }}
                onOpenAuth={() => {
                  setShowMobileCart(false);
                  setShowAuth(true);
                }}
                onToast={showToast}
              />
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={`toast ${toast.error ? 'error' : ''}`} role="status">
          {toast.msg}
        </div>
      )}
    </div>
  );
}
