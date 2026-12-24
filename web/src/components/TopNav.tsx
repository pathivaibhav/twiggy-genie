import {
  CloudRain,
  Compass,
  Package,
  ShoppingBag,
  Sparkles,
  Sun,
  Terminal,
  User as UserIcon,
} from 'lucide-react';
import type { User, WeatherContext } from '../types';

export type NavTab = 'genie' | 'explore' | 'orders' | 'mcp';

interface TopNavProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  user: User | null;
  context: WeatherContext | null;
  cartCount: number;
  onOpenAuth: () => void;
  onOpenProfile: () => void;
  onOpenMobileCart: () => void;
}

export function TopNav({
  activeTab,
  onTabChange,
  user,
  context,
  cartCount,
  onOpenAuth,
  onOpenProfile,
  onOpenMobileCart,
}: TopNavProps) {
  const WeatherIcon = context?.condition === 'rainy' ? CloudRain : Sun;

  return (
    <header className="top-nav">
      <div className="top-nav-inner">
        <button className="brand-mark" onClick={() => onTabChange('genie')} id="nav-brand-btn">
          <span className="brand-emblem">t</span>
          <span className="brand-wordmark">
            twiggy <span>genie</span>
          </span>
        </button>

        <nav className="nav-tabs" aria-label="Primary navigation">
          <button
            id="nav-tab-genie"
            className={`nav-tab ${activeTab === 'genie' ? 'active' : ''}`}
            onClick={() => onTabChange('genie')}
          >
            <Sparkles size={15} />
            <span className="tab-label">Genie</span>
          </button>
          <button
            id="nav-tab-explore"
            className={`nav-tab ${activeTab === 'explore' ? 'active' : ''}`}
            onClick={() => onTabChange('explore')}
          >
            <Compass size={15} />
            <span className="tab-label">Explore</span>
          </button>
          <button
            id="nav-tab-orders"
            className={`nav-tab ${activeTab === 'orders' ? 'active' : ''}`}
            onClick={() => onTabChange('orders')}
          >
            <Package size={15} />
            <span className="tab-label">Orders</span>
          </button>
          <button
            id="nav-tab-mcp"
            className={`nav-tab ${activeTab === 'mcp' ? 'active' : ''}`}
            onClick={() => onTabChange('mcp')}
          >
            <Terminal size={15} />
            <span className="tab-label">MCP Lab</span>
          </button>
        </nav>

        <div className="nav-actions">
          {context && (
            <div className="weather-chip" title={context.mood_prompt}>
              <WeatherIcon size={14} />
              <span>
                {context.city} · {context.temp_c}°C
              </span>
            </div>
          )}

          <button className="mobile-cart-btn" onClick={onOpenMobileCart} id="mobile-cart-btn">
            <ShoppingBag size={14} />
            <span className="mono">{cartCount}</span>
          </button>

          {user ? (
            <button className="profile-pill" onClick={onOpenProfile} id="nav-profile-btn">
              <span className="profile-avatar">{user.name.slice(0, 1).toUpperCase()}</span>
              <span className="profile-pill-meta">
                <span className="profile-pill-name">{user.name.split(' ')[0]}</span>
                <span className="profile-pill-diet">
                  {user.diet}
                  {user.allergens.length > 0 ? ` · ${user.allergens.length} shield` : ''}
                </span>
              </span>
            </button>
          ) : (
            <button className="btn btn-dark btn-sm" onClick={onOpenAuth} id="nav-signin-btn">
              <UserIcon size={14} />
              Sign in
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
