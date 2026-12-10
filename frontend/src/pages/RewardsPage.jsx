import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Gift,
  Wallet,
  History,
  Sparkles,
  Store,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ArrowUpRight,
  RefreshCw,
  Frown,
  Lock,
  X
} from 'lucide-react';
import ScratchModal from '../components/ScratchModal';
import GoldenCoinIcon from '../components/GoldenCoinIcon';
import './RewardsPage.css';

function formatDate(dateVal) {
  if (!dateVal) return '';
  try {
    return new Date(dateVal).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  } catch {
    return '';
  }
}

function getDaysRemaining(dateVal) {
  if (!dateVal) return null;
  const diffMs = new Date(dateVal).getTime() - Date.now();
  if (Number.isNaN(diffMs)) return null;
  if (diffMs <= 0) return 0;
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

export default function RewardsPage({ isLoggedIn }) {
  const [activeTab, setActiveTab] = useState('cards'); // 'cards' | 'wallets' | 'history'
  const [historyFilter, setHistoryFilter] = useState('ALL'); // 'ALL' | 'SCRATCHED' | 'CREDIT_SCRATCH' | 'DEBIT_REDEMPTION' | 'EXPIRED'
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(!isLoggedIn);
  const [errorMsg, setErrorMsg] = useState('');

  const [unscratchedCards, setUnscratchedCards] = useState([]);
  const [scratchedCards, setScratchedCards] = useState([]);
  const [expiredCards, setExpiredCards] = useState([]);
  const [shopBalances, setShopBalances] = useState([]);
  const [recentTransactions, setRecentTransactions] = useState([]);

  const [activeScratchCard, setActiveScratchCard] = useState(null);
  const [selectedShopGroup, setSelectedShopGroup] = useState(null);
  const shopDialogRef = useRef(null);
  const tabRefs = useRef({});

  const fetchRewardsData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [cardsRes, walletRes] = await Promise.all([
        fetch('/api/rewards/my-cards', { credentials: 'same-origin', headers: { Accept: 'application/json' } }),
        fetch('/api/rewards/wallet', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      ]);

      if (cardsRes.status === 401 || walletRes.status === 401) {
        setAuthRequired(true);
        setLoading(false);
        return;
      }

      const [cardsData, walletData] = await Promise.all([cardsRes.json(), walletRes.json()]);

      if (cardsData.success) {
        const nextUnscratched = cardsData.unscratched || [];
        setUnscratchedCards(nextUnscratched);
        setScratchedCards(cardsData.scratched || []);
        setExpiredCards(cardsData.expired || []);
        window.dispatchEvent(
          new CustomEvent('pasr:rewards-updated', { detail: { unscratchedCount: nextUnscratched.length } })
        );
      }

      if (walletData.success) {
        setShopBalances(walletData.shopBalances || []);
        setRecentTransactions(walletData.recentTransactions || []);
      }

      setAuthRequired(false);
    } catch {
      setErrorMsg('Unable to load your rewards right now. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRewardsData();
  }, [fetchRewardsData]);

  const totalActiveCoins = useMemo(
    () => shopBalances.reduce((sum, w) => sum + Number(w.activeCoins || 0), 0),
    [shopBalances]
  );

  const totalRupeeValue = useMemo(() => (totalActiveCoins / 100).toFixed(2), [totalActiveCoins]);

  // Consolidate scratched cards, redemptions & active balances into ONE card per shop
  const consolidatedShopRewards = useMemo(() => {
    const grouped = new Map();

    const ensureGroup = (key, defaults = {}) => {
      if (!grouped.has(key)) {
        grouped.set(key, {
          shopId: defaults.shopId || key,
          shopName: defaults.shopName || 'Shop',
          shopLocation: defaults.shopLocation || '',
          shopImage: defaults.shopImage || '',
          coinName: defaults.coinName || 'Coins',
          activeCoins: 0,
          hasWalletRecord: false,
          expiringSoon: 0,
          nearestExpiry: null,
          latestActivityAt: '',
          scratchedCards: [],
          expiredCards: [],
          transactions: [],
          unscratchedCount: 0
        });
      }
      return grouped.get(key);
    };

    for (const w of shopBalances) {
      const sid = String(w.shopId || '');
      if (!sid) continue;
      const g = ensureGroup(sid, {
        shopId: sid,
        shopName: w.shopName || 'Shop',
        shopLocation: w.shopLocation || '',
        shopImage: w.shopImage || '',
        coinName: w.coinName || 'Coins'
      });
      g.activeCoins = Number(w.activeCoins || 0);
      g.hasWalletRecord = true;
      g.expiringSoon = Number(w.expiringCoinsNext7Days || 0);
      g.nearestExpiry = w.nearestExpiry || null;
    }

    for (const card of scratchedCards) {
      const shop = card.shop && typeof card.shop === 'object' ? card.shop : {};
      const sid = String(shop._id || shop.id || card.shop || '');
      const fallbackName = shop.shopName || 'Shop';
      const key = sid || `name:${fallbackName}`;
      const g = ensureGroup(key, {
        shopId: sid || null,
        shopName: fallbackName,
        shopLocation: shop.location || '',
        coinName: card.coinName || 'Coins'
      });
      g.scratchedCards.push(card);
      const dt = String(card.scratchedAt || card.updatedAt || card.createdAt || '');
      if (dt > g.latestActivityAt) g.latestActivityAt = dt;
      if (!g.hasWalletRecord) {
        g.activeCoins += Number(card.rewardCoins || 0);
      }
    }

    for (const card of expiredCards) {
      const shop = card.shop && typeof card.shop === 'object' ? card.shop : {};
      const sid = String(shop._id || shop.id || card.shop || '');
      const fallbackName = shop.shopName || 'Shop';
      const key = sid || `name:${fallbackName}`;
      if (grouped.has(key)) {
        grouped.get(key).expiredCards.push(card);
      }
    }

    for (const card of unscratchedCards) {
      const shop = card.shop && typeof card.shop === 'object' ? card.shop : {};
      const sid = String(shop._id || shop.id || card.shop || '');
      const fallbackName = shop.shopName || 'Shop';
      const key = sid || `name:${fallbackName}`;
      if (grouped.has(key)) {
        grouped.get(key).unscratchedCount += 1;
      }
    }

    for (const tx of recentTransactions) {
      const sid = String(tx.shopId || '');
      const sname = String(tx.shopName || '').trim().toLowerCase();
      let g = sid ? grouped.get(sid) : null;
      if (!g && sname) {
        for (const candidate of grouped.values()) {
          if (candidate.shopName.trim().toLowerCase() === sname) {
            g = candidate;
            break;
          }
        }
      }
      if (g) {
        g.transactions.push(tx);
        const dt = String(tx.createdAt || '');
        if (dt > g.latestActivityAt) g.latestActivityAt = dt;
      }
    }

    return Array.from(grouped.values())
      .filter((g) => g.scratchedCards.length > 0 || g.activeCoins > 0)
      .sort((a, b) => {
        const aPos = a.activeCoins > 0 ? 1 : 0;
        const bPos = b.activeCoins > 0 ? 1 : 0;
        if (aPos !== bPos) return bPos - aPos;
        if (b.latestActivityAt !== a.latestActivityAt) {
          return b.latestActivityAt.localeCompare(a.latestActivityAt);
        }
        return b.activeCoins - a.activeCoins;
      });
  }, [shopBalances, scratchedCards, expiredCards, unscratchedCards, recentTransactions]);

  // Open / close native <dialog> for selected shop reward breakdown
  useEffect(() => {
    const dialog = shopDialogRef.current;
    if (!dialog) return;

    if (selectedShopGroup) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }

    const onClose = () => {
      dialog.returnValue = '';
      setSelectedShopGroup(null);
    };

    // Light-dismiss fallback for browsers lacking <dialog closedby="any"> (e.g. Safari)
    let pressedOutside = false;
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e) => {
      if (!('closedBy' in HTMLDialogElement.prototype)) {
        pressedOutside = isOutside(e);
      }
    };
    const onPointerUp = (e) => {
      if (!('closedBy' in HTMLDialogElement.prototype) && pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('close', onClose);
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('close', onClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [selectedShopGroup]);

  const selectedShopTimeline = useMemo(() => {
    if (!selectedShopGroup) return [];
    const items = [];
    for (const c of selectedShopGroup.scratchedCards) {
      const isLuck = c.isBetterLuckNextTime === true || Number(c.rewardCoins || 0) <= 0;
      items.push({
        id: `sc-${c._id || c.cardId}`,
        kind: isLuck ? 'LUCK' : 'WON',
        title: isLuck ? 'Better luck next time' : 'Scratch Card Reward',
        billNumber: c.billNumber || '',
        coins: Number(c.rewardCoins || 0),
        date: c.scratchedAt || c.updatedAt || c.createdAt,
        expiresAt: c.coinExpiresAt || null
      });
    }
    for (const c of selectedShopGroup.expiredCards) {
      items.push({
        id: `ex-${c._id || c.cardId}`,
        kind: 'EXPIRED_CARD',
        title: 'Unscratched card expired',
        billNumber: c.billNumber || '',
        coins: 0,
        date: c.cardExpiresAt || c.createdAt,
        expiresAt: null
      });
    }
    for (const tx of selectedShopGroup.transactions) {
      if (tx.type === 'CREDIT_SCRATCH') continue;
      items.push({
        id: `tx-${tx.id || tx._id}`,
        kind: tx.type,
        title: tx.type === 'DEBIT_REDEMPTION' ? 'Redeemed on Bill' : 'Coins Expired',
        subtitle: tx.description || '',
        coins: Number(tx.coins || 0),
        date: tx.createdAt,
        expiresAt: null
      });
    }
    return items.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());
  }, [selectedShopGroup]);

  // Combined timeline of scratched/expired cards and coin transactions for History tab
  const unifiedHistory = useMemo(() => {
    const txItems = recentTransactions.map((tx) => ({
      id: `tx-${tx.id || tx._id}`,
      category: tx.type, // CREDIT_SCRATCH | DEBIT_REDEMPTION | EXPIRED
      title: tx.shopName || 'Shop',
      subtitle: tx.description || (tx.type === 'DEBIT_REDEMPTION' ? 'Coins redeemed on bill' : 'Coin activity'),
      coins: tx.coins || 0,
      coinName: tx.coinName || 'Coins',
      rupeeValue: tx.rupeeValue || ((tx.coins || 0) / 100).toFixed(2),
      createdAt: tx.createdAt,
      isLuck: false
    }));

    const cardHistoryItems = [
      ...scratchedCards.map((c) => {
        const isLuck = c.isBetterLuckNextTime === true || Number(c.rewardCoins || 0) <= 0;
        return {
          id: `card-${c._id || c.cardId}`,
          category: 'SCRATCHED',
          title: c.shop?.shopName || 'Shop',
          subtitle: isLuck
            ? `Scratch Card${c.billNumber ? ` (#${c.billNumber})` : ''} — Better luck next time`
            : `Scratched${c.billNumber ? ` (Bill #${c.billNumber})` : ''} — Won ${c.rewardCoins} ${c.coinName || 'Coins'}`,
          coins: c.rewardCoins || 0,
          coinName: c.coinName || 'Coins',
          rupeeValue: ((c.rewardCoins || 0) / 100).toFixed(2),
          createdAt: c.scratchedAt || c.updatedAt || c.createdAt,
          isLuck
        };
      }),
      ...expiredCards.map((c) => ({
        id: `exp-${c._id || c.cardId}`,
        category: 'EXPIRED',
        title: c.shop?.shopName || 'Shop',
        subtitle: `Unscratched card expired${c.billNumber ? ` (Bill #${c.billNumber})` : ''}`,
        coins: 0,
        coinName: c.coinName || 'Coins',
        rupeeValue: '0.00',
        createdAt: c.cardExpiresAt || c.createdAt,
        isLuck: false
      }))
    ];

    const byDateDesc = (a, b) =>
      new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();

    if (historyFilter === 'ALL') {
      // Exclude CREDIT_SCRATCH transactions here since the scratched card entry already represents that event
      const nonCreditTx = txItems.filter((tx) => tx.category !== 'CREDIT_SCRATCH');
      return [...cardHistoryItems, ...nonCreditTx].sort(byDateDesc);
    }

    if (historyFilter === 'SCRATCHED') {
      return cardHistoryItems.filter((c) => c.category === 'SCRATCHED').sort(byDateDesc);
    }

    if (historyFilter === 'CREDIT_SCRATCH' || historyFilter === 'DEBIT_REDEMPTION') {
      return txItems.filter((tx) => tx.category === historyFilter).sort(byDateDesc);
    }

    return [...cardHistoryItems, ...txItems]
      .filter((item) => item.category === historyFilter)
      .sort(byDateDesc);
  }, [recentTransactions, scratchedCards, expiredCards, historyFilter]);

  const tabs = [
    { id: 'cards', label: 'Scratch Cards', icon: Gift, badge: unscratchedCards.length },
    { id: 'wallets', label: 'Shop Wallets', icon: Wallet, badge: shopBalances.length },
    { id: 'history', label: 'History', icon: History, badge: null }
  ];

  const handleTabKeyDown = (e, currentIdx) => {
    let nextIdx = null;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const nextTab = tabs[nextIdx];
      setActiveTab(nextTab.id);
      tabRefs.current[nextTab.id]?.focus();
    }
  };

  return (
    <main className="pasr-rewards-root">
      <div className="pasr-rewards-container">
        {/* Hero Header */}
        <section className="rw-hero" aria-labelledby="rewards-page-heading">
          <div className="rw-hero-glow" aria-hidden="true" />
          <div className="rw-hero-top">
            <div>
              <div className="rw-hero-badge">
                <Sparkles size={14} aria-hidden="true" />
                PASR Shop Rewards & Loyalty
              </div>
              <h1 id="rewards-page-heading" className="rw-hero-title">
                Rewards & Scratch Cards
              </h1>
              <p className="rw-hero-subtitle">
                Scratch cards earned from local verified shops to unlock shop-specific coins and redeem them as discounts on your next purchase.
              </p>
            </div>
            <div className="rw-rate-pill">
              <GoldenCoinIcon size={24} />
              <span>{totalActiveCoins.toLocaleString('en-IN')} Total Coins</span>
            </div>
          </div>

          {!authRequired && (
            <div className="rw-stats-grid">
              <div className="rw-stat-card">
                <span className="rw-stat-label">Ready to Scratch</span>
                <span className="rw-stat-value">{unscratchedCards.length}</span>
                <span className="rw-stat-sub">
                  {unscratchedCards.length === 1 ? 'Card waiting' : 'Cards waiting'}
                </span>
              </div>
              <div className="rw-stat-card">
                <span className="rw-stat-label">Active Coins</span>
                <span className="rw-stat-value">{totalActiveCoins.toLocaleString('en-IN')}</span>
                <span className="rw-stat-sub">Available across shops</span>
              </div>
              <div className="rw-stat-card">
                <span className="rw-stat-label">Shop Wallets</span>
                <span className="rw-stat-value">{shopBalances.length}</span>
                <span className="rw-stat-sub">{scratchedCards.length} cards scratched</span>
              </div>
            </div>
          )}
        </section>

        {/* Auth Prompt for Logged Out Visitors */}
        {authRequired ? (
          <section className="rw-auth-card" aria-labelledby="rewards-auth-title">
            <div className="rw-empty-icon">
              <Lock size={26} aria-hidden="true" />
            </div>
            <h2 id="rewards-auth-title" style={{ margin: '0 0 8px', fontSize: '20px', fontWeight: 800 }}>
              Login to View Your Scratch Cards & Coins
            </h2>
            <p style={{ margin: 0, fontSize: '14px', color: '#64748b', lineHeight: 1.6 }}>
              Every purchase at a participating verified PASR store gives you a Scratch Card. Sign in with your phone number to scratch cards, check shop coin balances, and view your full reward history.
            </p>
            <div className="rw-btn-row">
              <a href="/alreadyLogin" className="rw-btn-primary">
                Login Now
              </a>
              <a href="/customer/signup" className="rw-btn-secondary">
                Create Free Account
              </a>
            </div>
          </section>
        ) : (
          <>
            {/* Accessible Tabs */}
            <div className="rw-tabs-bar" role="tablist" aria-label="Rewards sections">
              {tabs.map((tab, idx) => {
                const Icon = tab.icon;
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabRefs.current[tab.id] = el;
                    }}
                    type="button"
                    role="tab"
                    id={`tab-${tab.id}`}
                    aria-selected={isSelected}
                    tabIndex={isSelected ? 0 : -1}
                    className="rw-tab-btn"
                    onClick={() => setActiveTab(tab.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  >
                    <Icon size={17} aria-hidden="true" />
                    <span>{tab.label}</span>
                    {tab.badge !== null && tab.badge > 0 && (
                      <span className="rw-tab-count">{tab.badge}</span>
                    )}
                  </button>
                );
              })}
            </div>

            {errorMsg && (
              <div
                role="alert"
                style={{
                  marginBottom: '18px',
                  padding: '14px 16px',
                  borderRadius: '14px',
                  background: '#FEF2F2',
                  border: '1px solid #FECACA',
                  color: '#991B1B',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  fontSize: '13px',
                  fontWeight: 700
                }}
              >
                <span>{errorMsg}</span>
                <button
                  type="button"
                  onClick={fetchRewardsData}
                  className="rw-btn-secondary"
                  style={{ minBlockSize: '34px', padding: '4px 12px', fontSize: '12px' }}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  Retry
                </button>
              </div>
            )}

            {loading ? (
              <div className="rw-empty-card" aria-busy="true">
                <p style={{ margin: 0, fontWeight: 700, color: '#64748b' }}>
                  Loading your scratch cards and shop coin wallets...
                </p>
              </div>
            ) : (
              <>
                {/* TAB 1: SCRATCH CARDS */}
                <div
                  role="tabpanel"
                  aria-labelledby="tab-cards"
                  hidden={activeTab !== 'cards'}
                  tabIndex={activeTab === 'cards' ? 0 : undefined}
                >
                  <div className="rw-section-header">
                    <h2 className="rw-section-title">
                      <Gift size={20} color="#D97706" aria-hidden="true" />
                      Cards Ready to Scratch
                    </h2>
                    <button
                      type="button"
                      onClick={fetchRewardsData}
                      className="rw-filter-chip"
                      aria-label="Refresh rewards"
                    >
                      <RefreshCw size={13} aria-hidden="true" style={{ marginRight: '6px', verticalAlign: '-2px' }} />
                      Refresh
                    </button>
                  </div>

                  {unscratchedCards.length === 0 ? (
                    <div className="rw-empty-card" style={{ marginBottom: '28px' }}>
                      <div className="rw-empty-icon">
                        <Gift size={28} aria-hidden="true" />
                      </div>
                      <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 800 }}>
                        No unscratched cards right now
                      </h3>
                      <p style={{ margin: '0 auto 16px', maxWidth: '420px', fontSize: '13px', color: '#64748b' }}>
                        Shop at participating verified stores on PASR (online or in-store billing) to receive free Scratch Cards with coin discounts for your next visit!
                      </p>
                      <a href="/shops" className="rw-btn-primary">
                        Explore Local Shops
                      </a>
                    </div>
                  ) : (
                    <div className="rw-cards-grid">
                      {unscratchedCards.map((card, idx) => {
                        const daysLeft = getDaysRemaining(card.cardExpiresAt);
                        const shopName = card.shop?.shopName || 'Partner Shop';
                        const coinName = card.coinName || 'Coins';
                        const isRoyal = idx % 2 === 0;
                        return (
                          <button
                            key={card._id || card.cardId}
                            type="button"
                            className={`rw-foil-card ${isRoyal ? 'royal' : ''}`}
                            onClick={() => setActiveScratchCard(card)}
                          >
                            <div className="rw-foil-pattern" aria-hidden="true" />
                            <div className="rw-foil-top">
                              <span className="rw-foil-pill">
                                {daysLeft !== null
                                  ? daysLeft <= 1
                                    ? 'Expires today'
                                    : `${daysLeft}d left`
                                  : 'PASR REWARD'}
                              </span>
                              <Sparkles size={15} color="#FEF08A" aria-hidden="true" />
                            </div>
                            <div className="rw-foil-body">
                              <div className="rw-foil-coin-wrap">
                                <GoldenCoinIcon size={44} />
                              </div>
                              <div className="rw-foil-shop">{shopName}</div>
                              <div className="rw-foil-meta">Win {coinName}</div>
                            </div>
                            <div className="rw-foil-cta">Tap to Scratch</div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Shop-Wise Consolidated Reward Cards (2 Cards Per Row) */}
                  {consolidatedShopRewards.length > 0 && (
                    <section aria-labelledby="shop-rewards-heading">
                      <div className="rw-section-header">
                        <h2 id="shop-rewards-heading" className="rw-section-title">
                          <CheckCircle2 size={19} color="#059669" aria-hidden="true" />
                          My Shop Rewards
                        </h2>
                        <span style={{ fontSize: '12px', fontWeight: 700, color: '#64748b' }}>
                          Tap a shop card to see all earned rewards
                        </span>
                      </div>
                      <div className="rw-cards-grid">
                        {consolidatedShopRewards.map((group) => {
                          const rewardCount = group.scratchedCards.length;
                          const isActive = group.activeCoins > 0;
                          return (
                            <button
                              key={String(group.shopId || group.shopName)}
                              type="button"
                              className={`rw-consolidated-card ${isActive ? 'active' : ''}`}
                              onClick={() => setSelectedShopGroup(group)}
                            >
                              <div className="rw-consolidated-top">
                                <span className="rw-consolidated-count">
                                  {rewardCount} {rewardCount === 1 ? 'Reward' : 'Rewards'}
                                </span>
                                {group.unscratchedCount > 0 ? (
                                  <span className="rw-consolidated-new">+{group.unscratchedCount} New</span>
                                ) : group.expiringSoon > 0 ? (
                                  <span className="rw-consolidated-exp">Expiring</span>
                                ) : (
                                  <span
                                    className={`rw-consolidated-dot ${isActive ? 'on' : ''}`}
                                    aria-hidden="true"
                                  />
                                )}
                              </div>

                              <div className="rw-consolidated-center">
                                <div className="rw-consolidated-coin-halo">
                                  <GoldenCoinIcon size={46} />
                                </div>
                                <div className={`rw-consolidated-coins ${isActive ? 'positive' : 'muted'}`}>
                                  {group.activeCoins.toLocaleString('en-IN')} Coins
                                </div>
                                <div className="rw-consolidated-shop">{group.shopName}</div>
                              </div>

                              <div className="rw-consolidated-cta">
                                <span>View Details</span>
                                <ArrowUpRight size={13} aria-hidden="true" />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </div>

                {/* TAB 2: SHOP WALLETS */}
                <div
                  role="tabpanel"
                  aria-labelledby="tab-wallets"
                  hidden={activeTab !== 'wallets'}
                  tabIndex={activeTab === 'wallets' ? 0 : undefined}
                >
                  <div className="rw-section-header">
                    <h2 className="rw-section-title">
                      <Wallet size={20} color="#1E3A8A" aria-hidden="true" />
                      Your Shop Coin Wallets
                    </h2>
                  </div>

                  {shopBalances.length === 0 ? (
                    <div className="rw-empty-card">
                      <div className="rw-empty-icon">
                        <Wallet size={28} aria-hidden="true" />
                      </div>
                      <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 800 }}>
                        No Shop Coins Yet
                      </h3>
                      <p style={{ margin: '0 auto 16px', maxWidth: '440px', fontSize: '13px', color: '#64748b' }}>
                        Each verified store issues its own loyalty coins via Scratch Cards. Redeem a shop's coins for instant bill discounts on your next purchase at that store.
                      </p>
                      <a href="/shops" className="rw-btn-primary">
                        Browse Local Shops
                      </a>
                    </div>
                  ) : (
                    <div className="rw-wallets-grid">
                      {shopBalances.map((wallet) => (
                        <article key={String(wallet.shopId)} className="rw-wallet-card">
                          <div className="rw-wallet-header">
                            <div className="rw-wallet-shop-info">
                              {wallet.shopImage ? (
                                <img
                                  src={wallet.shopImage}
                                  alt={wallet.shopName || 'Shop'}
                                  className="rw-shop-avatar"
                                />
                              ) : (
                                <div className="rw-shop-avatar" aria-hidden="true">
                                  <Store size={20} />
                                </div>
                              )}
                              <div style={{ minWidth: 0 }}>
                                <h3 className="rw-wallet-shop-name">{wallet.shopName || 'Shop'}</h3>
                                {wallet.shopLocation && (
                                  <div className="rw-wallet-shop-loc">{wallet.shopLocation}</div>
                                )}
                              </div>
                            </div>
                            <span className="rw-coin-badge">{wallet.coinName || 'Coins'}</span>
                          </div>

                          <div className="rw-wallet-balance-row">
                            <div>
                              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 700 }}>
                                Active Balance
                              </div>
                              <div className="rw-wallet-coins">
                                {Number(wallet.activeCoins || 0).toLocaleString('en-IN')}{' '}
                                <span style={{ fontSize: '13px', fontWeight: 700, color: '#475569' }}>
                                  {wallet.coinName || 'Coins'}
                                </span>
                              </div>
                            </div>
                          </div>

                          {wallet.expiringCoinsNext7Days > 0 ? (
                            <div className="rw-expiry-alert">
                              <AlertTriangle size={15} aria-hidden="true" />
                              <span>
                                {wallet.expiringCoinsNext7Days} coins expiring within 7 days!
                                {wallet.nearestExpiry ? ` (${formatDate(wallet.nearestExpiry)})` : ''}
                              </span>
                            </div>
                          ) : (
                            wallet.nearestExpiry &&
                            wallet.activeCoins > 0 && (
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  padding: '7px 11px',
                                  borderRadius: '10px',
                                  background: '#FFFBEB',
                                  border: '1px solid #FDE68A',
                                  color: '#92400E',
                                  fontSize: '12px',
                                  fontWeight: 700
                                }}
                              >
                                <Clock size={14} aria-hidden="true" />
                                <span>Valid until {formatDate(wallet.nearestExpiry)}</span>
                              </div>
                            )
                          )}

                          <div className="rw-wallet-footer">
                            <span>Redeemable at {wallet.shopName} (POS & Online)</span>
                            {wallet.shopId && (
                              <a href={`/shops/${wallet.shopId}`} className="rw-visit-shop-link">
                                Shop Now
                                <ArrowUpRight size={14} aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>

                {/* TAB 3: COMPLETE HISTORY */}
                <div
                  role="tabpanel"
                  aria-labelledby="tab-history"
                  hidden={activeTab !== 'history'}
                  tabIndex={activeTab === 'history' ? 0 : undefined}
                >
                  <div className="rw-section-header">
                    <h2 className="rw-section-title">
                      <History size={20} color="#1E3A8A" aria-hidden="true" />
                      Scratch Cards & Coin History
                    </h2>
                  </div>

                  <div className="rw-filter-row" role="group" aria-label="Filter history">
                    {[
                      { id: 'ALL', label: 'All Activity' },
                      { id: 'SCRATCHED', label: 'Scratched Cards' },
                      { id: 'CREDIT_SCRATCH', label: 'Coins Earned' },
                      { id: 'DEBIT_REDEMPTION', label: 'Redeemed' },
                      { id: 'EXPIRED', label: 'Expired' }
                    ].map((chip) => (
                      <button
                        key={chip.id}
                        type="button"
                        className="rw-filter-chip"
                        aria-pressed={historyFilter === chip.id}
                        onClick={() => setHistoryFilter(chip.id)}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>

                  {unifiedHistory.length === 0 ? (
                    <div className="rw-empty-card">
                      <div className="rw-empty-icon">
                        <Clock size={26} aria-hidden="true" />
                      </div>
                      <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 800 }}>
                        No reward history found
                      </h3>
                      <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>
                        Your scratched cards, earned coins, and bill redemptions will appear here.
                      </p>
                    </div>
                  ) : (
                    <ul className="rw-history-list">
                      {unifiedHistory.map((item) => {
                        const isDebit = item.category === 'DEBIT_REDEMPTION';
                        const isExpired = item.category === 'EXPIRED';
                        const iconClass = isExpired
                          ? 'expired'
                          : isDebit
                            ? 'redeemed'
                            : item.isLuck
                              ? 'luck'
                              : 'won';

                        return (
                          <li key={item.id} className="rw-history-item">
                            <div className="rw-history-left">
                              <div className={`rw-history-icon ${iconClass}`}>
                                {isExpired ? (
                                  <XCircle size={20} aria-hidden="true" />
                                ) : isDebit ? (
                                  <Store size={20} aria-hidden="true" />
                                ) : item.isLuck ? (
                                  <Frown size={20} aria-hidden="true" />
                                ) : (
                                  <GoldenCoinIcon size={24} />
                                )}
                              </div>
                              <div style={{ minWidth: 0 }}>
                                <div className="rw-history-title">{item.title}</div>
                                <div className="rw-history-sub">{item.subtitle}</div>
                              </div>
                            </div>
                            <div className="rw-history-right">
                              <div
                                className={`rw-history-amount ${
                                  isExpired || item.isLuck
                                    ? 'muted'
                                    : isDebit
                                      ? 'negative'
                                      : 'positive'
                                }`}
                              >
                                {isExpired
                                  ? 'Expired'
                                  : item.isLuck
                                    ? '0 Coins'
                                    : `${isDebit ? '-' : '+'}${item.coins} ${item.coinName}`}
                              </div>
                              <div className="rw-history-date">
                                {formatDate(item.createdAt)}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* Native <dialog> Interactive Scratch Card Modal */}
      {activeScratchCard && (
        <ScratchModal
          card={activeScratchCard}
          onClose={() => setActiveScratchCard(null)}
          onRevealed={fetchRewardsData}
        />
      )}

      {/* Native <dialog> Shop Consolidated Rewards Breakdown Modal */}
      <dialog
        ref={shopDialogRef}
        className="pasr-shop-rewards-dialog"
        closedby="any"
        aria-labelledby="shop-rewards-modal-title"
      >
        {selectedShopGroup && (
          <div className="rw-shop-modal-inner">
            <div className="rw-shop-modal-banner">
              <div className="rw-shop-modal-top">
                <div className="rw-shop-modal-brand">
                  <GoldenCoinIcon size={48} />
                  <div style={{ minWidth: 0 }}>
                    <h1 id="shop-rewards-modal-title" className="rw-shop-modal-title">
                      {selectedShopGroup.shopName}
                    </h1>
                    {selectedShopGroup.shopLocation && (
                      <div className="rw-shop-modal-loc">{selectedShopGroup.shopLocation}</div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  className="rw-shop-modal-close"
                  onClick={() => shopDialogRef.current?.close()}
                  aria-label="Close shop rewards dialog"
                  autoFocus
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>

              <div className="rw-shop-modal-balance">
                <div>
                  <div className="rw-shop-modal-balance-label">Accumulated Active Coins</div>
                  <div className="rw-shop-modal-balance-val">
                    {selectedShopGroup.activeCoins.toLocaleString('en-IN')}{' '}
                    <span>Coins</span>
                  </div>
                </div>
                {selectedShopGroup.shopId && !String(selectedShopGroup.shopId).startsWith('name:') && (
                  <a href={`/shops/${selectedShopGroup.shopId}`} className="rw-shop-modal-visit">
                    Shop Now
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </a>
                )}
              </div>

              {selectedShopGroup.nearestExpiry && selectedShopGroup.activeCoins > 0 && (
                <div className="rw-shop-modal-expiry">
                  <Clock size={13} aria-hidden="true" />
                  <span>Valid until {formatDate(selectedShopGroup.nearestExpiry)}</span>
                </div>
              )}
            </div>

            <div className="rw-shop-modal-body">
              <div className="rw-shop-modal-sec-head">
                <h2>Rewards From This Shop ({selectedShopTimeline.length})</h2>
                <span className="rw-coin-badge">{selectedShopGroup.coinName}</span>
              </div>

              {selectedShopTimeline.length === 0 ? (
                <p style={{ margin: '12px 0', color: '#64748b', fontSize: '13px' }}>
                  No reward cards recorded yet for this store.
                </p>
              ) : (
                <ul className="rw-history-list">
                  {selectedShopTimeline.map((ev) => {
                    const isWon = ev.kind === 'WON';
                    const isDebit = ev.kind === 'DEBIT_REDEMPTION';
                    const isExpired = ev.kind === 'EXPIRED' || ev.kind === 'EXPIRED_CARD';
                    const isLuck = ev.kind === 'LUCK';
                    return (
                      <li key={ev.id} className="rw-history-item">
                        <div className="rw-history-left">
                          {isWon ? (
                            <GoldenCoinIcon size={34} />
                          ) : (
                            <div className={`rw-history-icon ${isExpired ? 'expired' : isDebit ? 'redeemed' : 'luck'}`}>
                              {isExpired ? (
                                <XCircle size={18} aria-hidden="true" />
                              ) : isDebit ? (
                                <Store size={18} aria-hidden="true" />
                              ) : (
                                <Frown size={18} aria-hidden="true" />
                              )}
                            </div>
                          )}
                          <div style={{ minWidth: 0 }}>
                            <div className="rw-history-title">{ev.title}</div>
                            <div className="rw-history-sub">
                              {ev.billNumber ? `Bill #${ev.billNumber}` : ev.subtitle || 'Reward activity'}
                              {isWon && ev.expiresAt ? ` • Expires ${formatDate(ev.expiresAt)}` : ''}
                            </div>
                          </div>
                        </div>
                        <div className="rw-history-right">
                          <div
                            className={`rw-history-amount ${
                              isExpired || isLuck ? 'muted' : isDebit ? 'negative' : 'positive'
                            }`}
                          >
                            {isExpired ? 'Expired' : isLuck ? '0 Coins' : `${isDebit ? '-' : '+'}${ev.coins} Coins`}
                          </div>
                          <div className="rw-history-date">{formatDate(ev.date)}</div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
      </dialog>
    </main>
  );
}
