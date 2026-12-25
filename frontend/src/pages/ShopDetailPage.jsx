import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
    Search, Phone, MessageCircle, MapPin, Clock, Star, 
    Share2, Plus, Trash2, X, ChevronLeft, ChevronRight, 
    ShoppingBag, Check, AlertCircle, Sparkles, Tag
} from 'lucide-react';
import HomeDeliveryBadge from '../components/HomeDeliveryBadge';

const COLORS = {
    PRIMARY: '#1E3A8A',
    PRIMARY_LIGHT: '#EFF6FF',
    ACCENT: '#F97316',
    SUCCESS: '#16A34A',
    SUCCESS_LIGHT: '#DCFCE7',
    TEXT_MAIN: '#0F172A',
    TEXT_MUTED: '#64748B',
    BORDER: '#E2E8F0',
    BG: '#F8FAFC',
    CARD_BG: '#FFFFFF'
};

export default function ShopDetailPage({ shopId, isLoggedIn, isOwner }) {
    const [shop, setShop] = useState(null);
    const [displayItems, setDisplayItems] = useState([]);
    const [availableCategories, setAvailableCategories] = useState([]);
    const [selectedCategory, setSelectedCategory] = useState('All');
    const [searchQuery, setSearchQuery] = useState('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    // Banner slider state
    const [currentSlide, setCurrentSlide] = useState(0);
    const [touchStartX, setTouchStartX] = useState(null);
    const [touchEndX, setTouchEndX] = useState(null);
    const [isHoveringSlider, setIsHoveringSlider] = useState(false);

    // Banner management modal
    const [showBannerModal, setShowBannerModal] = useState(false);
    const [uploadingBanners, setUploadingBanners] = useState(false);
    const fileInputRef = useRef(null);

    // Item detail modal state
    const [selectedItem, setSelectedItem] = useState(null);
    const [itemQuantity, setItemQuantity] = useState(1);
    const [selectedSize, setSelectedSize] = useState('');
    const [addingToCartId, setAddingToCartId] = useState(null);

    const getSizeEntriesForItem = (item) => {
        if (!item) return [];
        if (Array.isArray(item.sizeStock) && item.sizeStock.length > 0) {
            return item.sizeStock.map(s => ({ size: String(s.size), stock: Number(s.stock) || 0 }));
        }
        const shopCat = (shop?.category || '').trim().toLowerCase();
        if ((shopCat === 'footwear' || shopCat === 'fashion') && Array.isArray(item.sizes) && item.sizes.length > 0) {
            return item.sizes.map(sz => ({ size: String(sz), stock: Number(item.quantity) || 0 }));
        }
        return [];
    };

    const openQuickView = (item) => {
        const sizeEntries = getSizeEntriesForItem(item);
        const firstInStock = sizeEntries.find(s => s.stock > 0)?.size || '';
        setSelectedItem(item);
        setSelectedSize(firstInStock);
        setItemQuantity(1);
    };

    // Review form state
    const [reviewRating, setReviewRating] = useState(5);
    const [reviewComment, setReviewComment] = useState('');
    const [submittingReview, setSubmittingReview] = useState(false);

    // Hover state for floating action buttons
    const [hoverCall, setHoverCall] = useState(false);
    const [hoverChat, setHoverChat] = useState(false);

    // Shop Info & QR popup modal state
    const [showShopInfoModal, setShowShopInfoModal] = useState(false);
    const [copiedLink, setCopiedLink] = useState(false);

    // Load initial data
    useEffect(() => {
        if (window.__INITIAL_SHOP_DATA__ && window.__INITIAL_SHOP_DATA__.shop) {
            const data = window.__INITIAL_SHOP_DATA__;
            setShop(data.shop);
            setDisplayItems(data.displayItems || []);
            setAvailableCategories(data.availableCategories || []);
            setLoading(false);
        } else {
            fetchShopDetails();
        }
    }, [shopId]);

    const fetchShopDetails = async () => {
        try {
            setLoading(true);
            const res = await fetch(`/shops/${shopId}`, {
                headers: { 'Accept': 'application/json' }
            });
            const data = await res.json();
            if (data.success && data.shop) {
                setShop(data.shop);
                setDisplayItems(data.displayItems || []);
                setAvailableCategories(data.availableCategories || []);
            } else {
                setError(data.message || 'Failed to load shop details');
            }
        } catch (err) {
            console.error('Error fetching shop:', err);
            setError('Could not connect to server.');
        } finally {
            setLoading(false);
        }
    };

    // Calculate open status
    const isOpen = useMemo(() => {
        if (!shop) return false;
        if (shop.isHoliday) return false;
        if (shop.isActive === false) return false;
        if (!shop.openingTime || !shop.closingTime) return true;
        try {
            const now = new Date();
            const istTime = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
            const [ohRaw, omRaw] = String(shop.openingTime).split(':');
            const [chRaw, cmRaw] = String(shop.closingTime).split(':');
            const oh = parseInt(ohRaw, 10);
            const om = parseInt(omRaw, 10) || 0;
            const ch = parseInt(chRaw, 10);
            const cm = parseInt(cmRaw, 10) || 0;
            if ([oh, om, ch, cm].some(Number.isNaN)) return true;
            const curMin = istTime.getUTCHours() * 60 + istTime.getUTCMinutes();
            const openMin = oh * 60 + om;
            const closeMin = ch * 60 + cm;
            if (openMin === closeMin) return true;
            if (closeMin > openMin) {
                return curMin >= openMin && curMin < closeMin;
            }
            return curMin >= openMin || curMin < closeMin;
        } catch (e) {
            return true;
        }
    }, [shop]);

    // Shop banners: up to 10 uploaded by shop itself
    const banners = useMemo(() => {
        if (!shop || !Array.isArray(shop.shopImage)) return [];
        return shop.shopImage.slice(0, 10);
    }, [shop]);

    // Auto-advance banner slider every 4s
    useEffect(() => {
        if (banners.length <= 1 || isHoveringSlider) return;
        const timer = setInterval(() => {
            setCurrentSlide(prev => (prev + 1) % banners.length);
        }, 4000);
        return () => clearInterval(timer);
    }, [banners.length, isHoveringSlider]);

    // Touch swipe handlers
    const handleTouchStart = (e) => setTouchStartX(e.targetTouches[0].clientX);
    const handleTouchMove = (e) => setTouchEndX(e.targetTouches[0].clientX);
    const handleTouchEnd = () => {
        if (!touchStartX || !touchEndX) return;
        const diff = touchStartX - touchEndX;
        if (diff > 50) {
            setCurrentSlide(prev => (prev + 1) % (banners.length || 1));
        } else if (diff < -50) {
            setCurrentSlide(prev => (prev - 1 + (banners.length || 1)) % (banners.length || 1));
        }
        setTouchStartX(null);
        setTouchEndX(null);
    };

    // Filter items by category & search query
    const filteredItems = useMemo(() => {
        return displayItems.filter(item => {
            const product = item.product || item;
            const name = (product.name || item.name || '').toLowerCase();
            const desc = (product.description || item.description || '').toLowerCase();
            const category = product.category || item.itemCategory || 'Others';

            const q = searchQuery.toLowerCase().trim();
            const matchesCategory = !q ? (selectedCategory === 'All' || category.toLowerCase() === selectedCategory.toLowerCase()) : true;
            const matchesSearch = !q || name.includes(q) || desc.includes(q);

            return matchesCategory && matchesSearch;
        });
    }, [displayItems, selectedCategory, searchQuery]);

    // Add to cart handler
    const handleAddToCart = async (e, item, qty = 1, chosenSize = '') => {
        e.stopPropagation();
        const itemId = item._id || item.id || (item.product && item.product._id);
        if (!itemId) return false;

        const sizeEntries = getSizeEntriesForItem(item);
        const cleanSize = String(chosenSize || '').trim();
        if (sizeEntries.length > 0 && !cleanSize) {
            openQuickView(item);
            return false;
        }

        setAddingToCartId(itemId);
        try {
            const res = await fetch('/api/cart/add', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify({ itemId, quantity: qty, selectedSize: cleanSize })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.success) {
                const badge = document.querySelector('.cart-badge');
                if (badge && data.cart && data.cart.items) {
                    badge.textContent = data.cart.items.length;
                    badge.style.display = 'inline-block';
                }
                setAddingToCartId('success-' + itemId);
                setTimeout(() => setAddingToCartId(null), 1200);
                return true;
            } else if (res.status === 401) {
                window.location.href = `/alreadyLogin?redirect=${encodeURIComponent('/shops/' + shopId)}`;
                return false;
            } else {
                alert(data.message || 'Could not add to cart');
                setAddingToCartId(null);
                return false;
            }
        } catch (err) {
            console.error('Add to cart error:', err);
            alert('Network error. Please try again.');
            setAddingToCartId(null);
            return false;
        }
    };

    // Owner: Upload advertisement banners
    const handleBannerUpload = async (e) => {
        const files = e.target.files;
        if (!files || !files.length) return;

        const availableSlots = 10 - (banners.length || 0);
        if (availableSlots <= 0) {
            alert('Maximum 10 banners allowed. Please delete existing banners first.');
            return;
        }

        const formData = new FormData();
        const toUploadCount = Math.min(files.length, availableSlots);
        for (let i = 0; i < toUploadCount; i++) {
            formData.append('banners', files[i]);
        }

        setUploadingBanners(true);
        try {
            const res = await fetch(`/shops/${shopId}/banners`, {
                method: 'POST',
                body: formData
            });
            const data = await res.json();
            if (data.success) {
                setShop(prev => ({ ...prev, shopImage: data.banners }));
                setShowBannerModal(false);
            } else {
                alert(data.message || 'Failed to upload banners');
            }
        } catch (err) {
            console.error('Banner upload error:', err);
            alert('Upload failed. Please try again.');
        } finally {
            setUploadingBanners(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    // Owner: Delete a banner
    const handleDeleteBanner = async (index) => {
        if (!confirm('Are you sure you want to delete this promotional banner?')) return;
        try {
            const res = await fetch(`/shops/${shopId}/banners/${index}`, {
                method: 'DELETE'
            });
            const data = await res.json();
            if (data.success) {
                setShop(prev => ({ ...prev, shopImage: data.banners }));
                if (currentSlide >= data.banners.length) {
                    setCurrentSlide(Math.max(0, data.banners.length - 1));
                }
            } else {
                alert(data.message || 'Failed to delete banner');
            }
        } catch (err) {
            console.error('Banner delete error:', err);
            alert('Could not delete banner');
        }
    };

    // Submit Review
    const handleSubmitReview = async (e) => {
        e.preventDefault();
        if (!reviewComment.trim()) return;
        setSubmittingReview(true);
        try {
            const res = await fetch(`/shops/${shopId}/reviews`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    review: { ratings: reviewRating, comment: reviewComment.trim() }
                })
            });
            if (res.ok) {
                setReviewComment('');
                fetchShopDetails();
            } else if (res.status === 401) {
                window.location.href = `/alreadyLogin?redirect=/shops/${shopId}`;
            } else {
                alert('Could not submit review.');
            }
        } catch (err) {
            console.error('Review submit error:', err);
        } finally {
            setSubmittingReview(false);
        }
    };

    // Share shop link
    const handleShare = () => {
        const url = window.location.href;
        if (navigator.share) {
            navigator.share({
                title: shop?.shopName || 'Shop on PASR',
                text: `Visit ${shop?.shopName} on PASR!`,
                url: url
            }).catch(() => {});
        } else {
            navigator.clipboard.writeText(url);
            alert('Shop link copied to clipboard!');
        }
    };

    if (loading) {
        return (
            <div style={{ minHeight: '400px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '60px 20px' }}>
                <div style={{ width: '40px', height: '40px', border: '4px solid #1E3A8A', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
                <p style={{ marginTop: '16px', color: COLORS.TEXT_MUTED, fontWeight: '600', fontSize: '14px' }}>Loading storefront...</p>
                <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
            </div>
        );
    }

    if (error || !shop) {
        return (
            <div style={{ minHeight: '400px', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '60px 20px' }}>
                <div style={{ textAlign: 'center', maxWidth: '420px', background: '#FFF', padding: '32px', borderRadius: '24px', border: `1px solid ${COLORS.BORDER}`, boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                    <AlertCircle style={{ width: '48px', height: '48px', color: '#EF4444', margin: '0 auto 12px' }} />
                    <h2 style={{ fontSize: '20px', fontWeight: '800', color: COLORS.TEXT_MAIN, marginBottom: '8px' }}>Shop Not Found</h2>
                    <p style={{ color: COLORS.TEXT_MUTED, fontSize: '14px', marginBottom: '20px' }}>{error || 'This shop does not exist or has been removed.'}</p>
                    <a href="/shop-items" style={{ display: 'inline-block', background: COLORS.PRIMARY, color: '#FFF', padding: '10px 20px', borderRadius: '12px', fontWeight: '700', textDecoration: 'none', fontSize: '14px' }}>
                        Explore Other Shops
                    </a>
                </div>
            </div>
        );
    }

    const shopLogo = (banners.length > 0 && banners[0]?.url) ? banners[0].url : null;
    const ownerPhone = shop.owner?.username || '';

    return (
        <div style={{ width: '100%', maxWidth: '1200px', margin: '0 auto', fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', color: COLORS.TEXT_MAIN, boxSizing: 'border-box' }}>
            
            {/* Global Keyframes & Responsive Utility Styles */}
            <style>{`
                .storefront-grid {
                    display: grid;
                    grid-template-columns: repeat(4, 1fr);
                    gap: 16px;
                }
                @media (max-width: 1024px) {
                    .storefront-grid {
                        grid-template-columns: repeat(3, 1fr) !important;
                    }
                }
                @media (max-width: 640px) {
                    .storefront-grid {
                        grid-template-columns: repeat(2, 1fr) !important;
                        gap: 10px !important;
                    }
                    .header-content-wrap {
                        display: flex !important;
                        flex-direction: row !important;
                        justify-content: space-between !important;
                        align-items: center !important;
                        gap: 12px !important;
                    }
                    .header-logo-row {
                        display: flex !important;
                        align-items: center !important;
                        gap: 6px !important;
                        flex-shrink: 0 !important;
                    }
                }
                .hover-scale {
                    transition: transform 0.2s ease, box-shadow 0.2s ease;
                }
                .hover-scale:hover {
                    transform: translateY(-3px);
                    box-shadow: 0 10px 20px -3px rgba(0,0,0,0.08) !important;
                }
                .pill-btn {
                    transition: all 0.2s ease;
                }
                .pill-btn:hover {
                    opacity: 0.9;
                }
            `}</style>

            {/* Owner Management Bar */}
            {isOwner && (
                <div style={{
                    background: '#FEF3C7',
                    border: '1px solid #FDE68A',
                    borderRadius: '16px',
                    padding: '12px 18px',
                    marginBottom: '16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '10px'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#D97706', display: 'inline-block' }} />
                        <span style={{ fontSize: '13px', fontWeight: '800', color: '#92400E' }}>Owner Storefront Mode</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <a 
                            href="/api/orders/my-shop-orders" 
                            style={{ background: COLORS.PRIMARY, color: '#FFF', padding: '6px 14px', borderRadius: '10px', fontSize: '12px', fontWeight: '700', textDecoration: 'none' }}
                        >
                            Shop Orders
                        </a>
                        <a 
                            href={`/shops/${shopId}/edit`} 
                            style={{ background: '#FFF', color: COLORS.TEXT_MAIN, border: `1px solid ${COLORS.BORDER}`, padding: '6px 14px', borderRadius: '10px', fontSize: '12px', fontWeight: '700', textDecoration: 'none' }}
                        >
                            Edit Shop
                        </a>
                        <button
                            onClick={() => setShowBannerModal(true)}
                            style={{ background: '#0F172A', color: '#FFF', border: 'none', padding: '6px 14px', borderRadius: '10px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
                        >
                            <Tag style={{ width: '12px', height: '12px' }} />
                            Manage Banners ({banners.length}/10)
                        </button>
                    </div>
                </div>
            )}

            {/* 1. TOP HEADER SECTION */}
            <header style={{
                background: '#FFFFFF',
                borderRadius: '20px',
                padding: '14px 18px',
                border: `1px solid ${COLORS.BORDER}`,
                boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
                marginBottom: banners.length > 0 ? '16px' : '20px'
            }}>
                {/* Back to Home Navigation */}
                <div style={{ marginBottom: '8px' }}>
                    <a 
                        href="/" 
                        style={{ 
                            display: 'inline-flex', 
                            alignItems: 'center', 
                            gap: '4px', 
                            color: COLORS.TEXT_MUTED, 
                            textDecoration: 'none', 
                            fontSize: '12px', 
                            fontWeight: '700' 
                        }}
                    >
                        <ChevronLeft style={{ width: '14px', height: '14px' }} /> Back to PASR
                    </a>
                </div>

                <div className="header-content-wrap" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '14px' }}>
                    {/* Left: Shop Name & Status */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px', flexWrap: 'wrap' }}>
                            <span style={{
                                padding: '3px 8px',
                                borderRadius: '99px',
                                fontSize: '10px',
                                fontWeight: '700',
                                background: COLORS.PRIMARY_LIGHT,
                                color: COLORS.PRIMARY,
                                border: '1px solid #DBEAFE'
                            }}>
                                {shop.category || 'Store'}
                            </span>
                            {shop.isHoliday ? (
                                <span style={{ padding: '3px 8px', borderRadius: '99px', fontSize: '10px', fontWeight: '800', background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A' }}>
                                    🏖️ Holiday
                                </span>
                            ) : isOpen ? (
                                <span style={{ padding: '3px 8px', borderRadius: '99px', fontSize: '10px', fontWeight: '800', background: COLORS.SUCCESS_LIGHT, color: COLORS.SUCCESS, border: '1px solid #86EFAC', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: '#22C55E', display: 'inline-block' }} />
                                    Open
                                </span>
                            ) : (
                                <span style={{ padding: '3px 8px', borderRadius: '99px', fontSize: '10px', fontWeight: '800', background: '#FEE2E2', color: '#991B1B', border: '1px solid #FCA5A5' }}>
                                    Closed
                                </span>
                            )}
                            <HomeDeliveryBadge
                                available={shop.homeDeliveryAvailable !== false}
                                variant="profile"
                            />
                        </div>

                        <h1 style={{
                            fontSize: '20px',
                            fontWeight: '800',
                            color: COLORS.TEXT_MAIN,
                            margin: '0 0 3px 0',
                            letterSpacing: '-0.3px',
                            lineHeight: '1.2'
                        }}>
                            {shop.shopName}
                        </h1>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '12px', color: COLORS.TEXT_MUTED, flexWrap: 'wrap' }}>
                            {shop.location && (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                    <MapPin style={{ width: '13px', height: '13px', color: '#94A3B8' }} />
                                    <span>{shop.location}</span>
                                </span>
                            )}
                            {shop.openingTime && shop.closingTime && (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                    <Clock style={{ width: '13px', height: '13px', color: '#94A3B8' }} />
                                    <span>{shop.openingTime} - {shop.closingTime}</span>
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Right: Actions & Circular Shop Logo Button */}
                    <div className="header-logo-row" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                        {/* If no offers, show Call and Chat right in header for immediate access */}
                        {banners.length === 0 && ownerPhone && (
                            <>
                                <a
                                    href={`tel:${ownerPhone}`}
                                    title={`Call ${ownerPhone}`}
                                    style={{
                                        width: '36px',
                                        height: '36px',
                                        borderRadius: '50%',
                                        background: COLORS.PRIMARY,
                                        color: '#FFF',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        textDecoration: 'none',
                                        boxShadow: '0 2px 6px rgba(30, 58, 138, 0.25)'
                                    }}
                                >
                                    <Phone style={{ width: '15px', height: '15px' }} />
                                </a>
                                <a
                                    href={`https://wa.me/91${ownerPhone}?text=Hello%20${encodeURIComponent(shop.shopName)},%20I%20am%20browsing%20your%20store%20on%20PASR.`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="Chat on WhatsApp"
                                    style={{
                                        width: '36px',
                                        height: '36px',
                                        borderRadius: '50%',
                                        background: '#25D366',
                                        color: '#FFF',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        textDecoration: 'none',
                                        boxShadow: '0 2px 6px rgba(37, 211, 102, 0.25)'
                                    }}
                                >
                                    <MessageCircle style={{ width: '15px', height: '15px' }} />
                                </a>
                            </>
                        )}
                        {/* Profile Button: Opens popup with QR, share link, timings & details */}
                        <button
                            onClick={() => setShowShopInfoModal(true)}
                            title="Click to view shop details, QR code & share"
                            className="hover-scale"
                            style={{
                                width: '54px',
                                height: '54px',
                                borderRadius: '50%',
                                border: `2px solid ${COLORS.PRIMARY}`,
                                boxShadow: '0 2px 8px rgba(30, 58, 138, 0.15)',
                                overflow: 'hidden',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                background: '#FFF',
                                cursor: 'pointer',
                                padding: 0,
                                position: 'relative'
                            }}
                        >
                            {shopLogo ? (
                                <img src={shopLogo} alt={shop.shopName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            ) : (
                                <div style={{ width: '100%', height: '100%', background: 'linear-gradient(135deg, #1E3A8A, #3B82F6)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#FFF', fontWeight: '900', fontSize: '20px' }}>
                                    {(shop.shopName || 'S').charAt(0).toUpperCase()}
                                </div>
                            )}
                        </button>
                    </div>
                </div>

                {/* Compact Search Bar inside Storefront */}
                <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: `1px solid ${COLORS.BORDER}` }}>
                    <div style={{ position: 'relative', width: '100%' }}>
                        <Search style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', width: '16px', height: '16px', color: '#94A3B8' }} />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search products from this shop..."
                            style={{
                                width: '100%',
                                padding: '8px 36px 8px 38px',
                                borderRadius: '99px',
                                border: `1px solid ${COLORS.BORDER}`,
                                background: '#F8FAFC',
                                fontSize: '13px',
                                fontWeight: '500',
                                color: COLORS.TEXT_MAIN,
                                outline: 'none',
                                boxSizing: 'border-box'
                            }}
                        />
                        {searchQuery && (
                            <button
                                onClick={() => setSearchQuery('')}
                                style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', cursor: 'pointer', color: '#94A3B8' }}
                            >
                                <X style={{ width: '14px', height: '14px' }} />
                            </button>
                        )}
                    </div>
                </div>
            </header>

            {/* 2. PROMOTIONAL ADVERTISEMENT SLIDER SECTION (Only shown when shop has uploaded offers and user is not actively searching) */}
            {banners.length > 0 && !searchQuery.trim() && (
                <section 
                    style={{ position: 'relative', marginBottom: '24px' }}
                    onMouseEnter={() => setIsHoveringSlider(true)}
                    onMouseLeave={() => setIsHoveringSlider(false)}
                    onTouchStart={handleTouchStart}
                    onTouchMove={handleTouchMove}
                    onTouchEnd={handleTouchEnd}
                >
                    <div style={{
                        position: 'relative',
                        overflow: 'hidden',
                        borderRadius: '20px',
                        background: '#0F172A',
                        boxShadow: '0 6px 20px rgba(0,0,0,0.06)',
                        height: '220px',
                        display: 'flex',
                        alignItems: 'center'
                    }}>
                        <div style={{
                            display: 'flex',
                            width: '100%',
                            height: '100%',
                            transform: `translateX(-${currentSlide * 100}%)`,
                            transition: 'transform 0.5s ease-out'
                        }}>
                            {banners.map((b, idx) => (
                                <div key={idx} style={{ flex: '0 0 100%', width: '100%', height: '100%', position: 'relative', background: '#0F172A' }}>
                                    <img 
                                        src={b.url} 
                                        alt={`Promotion ${idx + 1}`} 
                                        style={{ width: '100%', height: '100%', objectFit: 'cover' }} 
                                    />
                                    <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to top, rgba(0,0,0,0.7) 0%, transparent 60%)' }} />
                                    <div style={{ position: 'absolute', bottom: '14px', left: '18px', color: '#FFF', fontSize: '12px', fontWeight: '700' }}>
                                        Offer {idx + 1} of {banners.length}
                                    </div>
                                </div>
                            ))}
                        </div>

                        {/* Slider Arrows */}
                        {banners.length > 1 && (
                            <>
                                <button
                                    onClick={() => setCurrentSlide(prev => (prev - 1 + banners.length) % banners.length)}
                                    style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', width: '32px', height: '32px', borderRadius: '50%', background: 'rgba(255,255,255,0.85)', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', boxShadow: '0 2px 6px rgba(0,0,0,0.15)' }}
                                >
                                    <ChevronLeft style={{ width: '18px', height: '18px', color: COLORS.TEXT_MAIN }} />
                                </button>
                                <button
                                    onClick={() => setCurrentSlide(prev => (prev + 1) % banners.length)}
                                    style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', width: '32px', height: '32px', borderRadius: '50%', background: 'rgba(255,255,255,0.85)', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', boxShadow: '0 2px 6px rgba(0,0,0,0.15)' }}
                                >
                                    <ChevronRight style={{ width: '18px', height: '18px', color: COLORS.TEXT_MAIN }} />
                                </button>
                            </>
                        )}

                        {/* Pagination Dots */}
                        {banners.length > 1 && (
                            <div style={{ position: 'absolute', bottom: '14px', right: '18px', display: 'flex', gap: '5px', zIndex: 5 }}>
                                {banners.map((_, i) => (
                                    <button
                                        key={i}
                                        onClick={() => setCurrentSlide(i)}
                                        style={{
                                            width: currentSlide === i ? '18px' : '6px',
                                            height: '5px',
                                            borderRadius: '3px',
                                            background: currentSlide === i ? '#FFF' : 'rgba(255,255,255,0.4)',
                                            border: 'none',
                                            padding: 0,
                                            cursor: 'pointer',
                                            transition: 'all 0.3s ease'
                                        }}
                                    />
                                ))}
                            </div>
                        )}
                    </div>

                    {/* 3. FLOATING CALL & CHAT ACTION BUTTONS (Over Banner) */}
                    {ownerPhone && (
                        <div style={{
                            position: 'absolute',
                            right: '16px',
                            bottom: '-16px',
                            display: 'flex',
                            gap: '8px',
                            zIndex: 10
                        }}>
                            <a
                                href={`tel:${ownerPhone}`}
                                onMouseEnter={() => setHoverCall(true)}
                                onMouseLeave={() => setHoverCall(false)}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    background: COLORS.PRIMARY,
                                    color: '#FFF',
                                    padding: hoverCall ? '8px 16px' : '9px',
                                    borderRadius: '99px',
                                    textDecoration: 'none',
                                    border: '2px solid #FFF',
                                    boxShadow: '0 4px 12px rgba(30, 58, 138, 0.35)',
                                    transition: 'all 0.3s ease',
                                    cursor: 'pointer'
                                }}
                                title={`Call ${ownerPhone}`}
                            >
                                <Phone style={{ width: '16px', height: '16px' }} />
                                {hoverCall && (
                                    <span style={{ marginLeft: '6px', fontSize: '12px', fontWeight: '800', whiteSpace: 'nowrap' }}>
                                        Call {ownerPhone}
                                    </span>
                                )}
                            </a>

                            <a
                                href={`https://wa.me/91${ownerPhone}?text=Hello%20${encodeURIComponent(shop.shopName)},%20I%20am%20browsing%20your%20store%20on%20PASR.`}
                                target="_blank"
                                rel="noopener noreferrer"
                                onMouseEnter={() => setHoverChat(true)}
                                onMouseLeave={() => setHoverChat(false)}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    background: '#25D366',
                                    color: '#FFF',
                                    padding: hoverChat ? '8px 16px' : '9px',
                                    borderRadius: '99px',
                                    textDecoration: 'none',
                                    border: '2px solid #FFF',
                                    boxShadow: '0 4px 12px rgba(37, 211, 102, 0.35)',
                                    transition: 'all 0.3s ease',
                                    cursor: 'pointer'
                                }}
                                title="Chat on WhatsApp"
                            >
                                <MessageCircle style={{ width: '16px', height: '16px' }} />
                                {hoverChat && (
                                    <span style={{ marginLeft: '6px', fontSize: '12px', fontWeight: '800', whiteSpace: 'nowrap' }}>
                                        Chat
                                    </span>
                                )}
                            </a>
                        </div>
                    )}
                </section>
            )}

            {/* Active Search Results Header (Displayed right under search bar during search) */}
            {searchQuery.trim() && (
                <section style={{ marginBottom: '16px', marginTop: '4px' }}>
                    <div style={{
                        background: '#EFF6FF',
                        borderRadius: '16px',
                        padding: '12px 18px',
                        border: '1px solid #BFDBFE',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '10px'
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <Search style={{ width: '16px', height: '16px', color: '#1D4ED8' }} />
                            <span style={{ fontSize: '13px', color: '#1E293B', fontWeight: '600' }}>
                                Results for <strong style={{ color: '#1D4ED8' }}>"{searchQuery}"</strong>
                            </span>
                            <span style={{
                                background: '#DBEAFE',
                                color: '#1D4ED8',
                                fontSize: '11px',
                                fontWeight: '800',
                                padding: '3px 9px',
                                borderRadius: '99px'
                            }}>
                                {filteredItems.length} {filteredItems.length === 1 ? 'item found' : 'items found'}
                            </span>
                        </div>
                        <button
                            onClick={() => setSearchQuery('')}
                            style={{
                                background: '#FFF',
                                border: '1px solid #CBD5E1',
                                borderRadius: '10px',
                                padding: '6px 14px',
                                fontSize: '12px',
                                fontWeight: '700',
                                color: '#334155',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
                            }}
                        >
                            <X style={{ width: '14px', height: '14px' }} /> Clear Search
                        </button>
                    </div>
                </section>
            )}

            {/* 4. SHOP CATEGORIES SECTION ("Explore Shop Items") - Only shown when not searching */}
            {!searchQuery.trim() && (
                <section style={{ marginBottom: '24px', marginTop: '16px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                        <h2 style={{ fontSize: '20px', fontWeight: '900', color: COLORS.TEXT_MAIN, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                            Explore Shop Items
                            <span style={{ fontSize: '11px', fontWeight: '700', background: '#E2E8F0', color: '#475569', padding: '3px 8px', borderRadius: '99px' }}>
                                {filteredItems.length}
                            </span>
                        </h2>
                    </div>

                    {/* Horizontal Category Pills */}
                    <div style={{
                        display: 'flex',
                        gap: '10px',
                        overflowX: 'auto',
                        paddingBottom: '8px',
                        scrollbarWidth: 'none',
                        WebkitOverflowScrolling: 'touch'
                    }}>
                        <button
                            onClick={() => setSelectedCategory('All')}
                            className="pill-btn"
                            style={{
                                padding: '8px 18px',
                                borderRadius: '99px',
                                fontSize: '13px',
                                fontWeight: '700',
                                whiteSpace: 'nowrap',
                                cursor: 'pointer',
                                border: selectedCategory === 'All' ? 'none' : `1px solid ${COLORS.BORDER}`,
                                background: selectedCategory === 'All' ? '#0F172A' : '#FFFFFF',
                                color: selectedCategory === 'All' ? '#FFFFFF' : '#475569',
                                boxShadow: selectedCategory === 'All' ? '0 4px 10px rgba(0,0,0,0.1)' : 'none'
                            }}
                        >
                            All Items
                        </button>
                        {availableCategories.map((cat, idx) => (
                            <button
                                key={idx}
                                onClick={() => setSelectedCategory(cat)}
                                className="pill-btn"
                                style={{
                                    padding: '8px 18px',
                                    borderRadius: '99px',
                                    fontSize: '13px',
                                    fontWeight: '700',
                                    whiteSpace: 'nowrap',
                                    cursor: 'pointer',
                                    border: selectedCategory === cat ? 'none' : `1px solid ${COLORS.BORDER}`,
                                    background: selectedCategory === cat ? COLORS.PRIMARY : '#FFFFFF',
                                    color: selectedCategory === cat ? '#FFFFFF' : '#475569',
                                    boxShadow: selectedCategory === cat ? '0 4px 10px rgba(30, 58, 138, 0.2)' : 'none'
                                }}
                            >
                                {cat}
                            </button>
                        ))}
                    </div>
                </section>
            )}

            {/* 5. PRODUCT SHOWCASE SECTION (Responsive Grid) */}
            <section style={{ marginBottom: '40px' }}>
                {filteredItems.length === 0 ? (
                    <div style={{
                        background: '#FFFFFF',
                        borderRadius: '24px',
                        padding: '48px 20px',
                        textAlign: 'center',
                        border: `1px solid ${COLORS.BORDER}`
                    }}>
                        <ShoppingBag style={{ width: '48px', height: '48px', color: '#94A3B8', margin: '0 auto 12px' }} />
                        <h3 style={{ fontSize: '18px', fontWeight: '800', color: COLORS.TEXT_MAIN, marginBottom: '6px' }}>No products found</h3>
                        <p style={{ color: COLORS.TEXT_MUTED, fontSize: '13px', maxWidth: '360px', margin: '0 auto 16px' }}>
                            {searchQuery ? `No items match "${searchQuery}" in this shop.` : 'This category does not have items in stock right now.'}
                        </p>
                        {(searchQuery || selectedCategory !== 'All') && (
                            <button
                                onClick={() => { setSearchQuery(''); setSelectedCategory('All'); }}
                                style={{ background: '#0F172A', color: '#FFF', border: 'none', padding: '10px 20px', borderRadius: '12px', fontWeight: '700', fontSize: '13px', cursor: 'pointer' }}
                            >
                                Reset Filters
                            </button>
                        )}
                    </div>
                ) : (
                    <div className="storefront-grid">
                        {filteredItems.map((item, idx) => {
                            const product = item.product || item;
                            const name = product.name || item.name || 'Product';
                            const price = item.price || 0;
                            const discount = item.discount || 0;
                            const qty = item.quantity || 0;
                            const isOutOfStock = qty <= 0;
                            const discountedPrice = discount > 0 ? Math.round(price * (1 - discount / 100)) : price;
                            const imgUrl = (product.img && product.img.url) ? product.img.url : (item.img && item.img.url ? item.img.url : null);
                            const itemId = item._id || item.id || (product && product._id);

                            return (
                                <div
                                    key={itemId || idx}
                                    onClick={() => openQuickView(item)}
                                    className="hover-scale"
                                    style={{
                                        background: '#FFFFFF',
                                        borderRadius: '20px',
                                        border: `1px solid ${COLORS.BORDER}`,
                                        padding: '12px',
                                        boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        justifyContent: 'space-between',
                                        cursor: 'pointer',
                                        position: 'relative'
                                    }}
                                >
                                    <div>
                                        {/* Square Aspect Ratio Image Container */}
                                        <div style={{
                                            position: 'relative',
                                            width: '100%',
                                            aspectRatio: '1',
                                            borderRadius: '14px',
                                            overflow: 'hidden',
                                            background: '#F8FAFC',
                                            marginBottom: '10px'
                                        }}>
                                            {imgUrl ? (
                                                <img 
                                                    src={imgUrl} 
                                                    alt={name} 
                                                    loading="lazy" 
                                                    style={{ width: '100%', height: '100%', objectFit: 'cover' }} 
                                                />
                                            ) : (
                                                <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#94A3B8' }}>
                                                    <ShoppingBag style={{ width: '28px', height: '28px' }} />
                                                    <span style={{ fontSize: '10px', marginTop: '4px' }}>No Image</span>
                                                </div>
                                            )}

                                            {/* Discount Tag */}
                                            {discount > 0 && !isOutOfStock && (
                                                <div style={{
                                                    position: 'absolute',
                                                    top: '8px',
                                                    left: '8px',
                                                    background: 'linear-gradient(135deg, #F59E0B, #EA580C)',
                                                    color: '#FFF',
                                                    fontSize: '10px',
                                                    fontWeight: '900',
                                                    padding: '3px 7px',
                                                    borderRadius: '8px',
                                                    boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
                                                }}>
                                                    {discount}% OFF
                                                </div>
                                            )}

                                            {/* Out of Stock Overlay */}
                                            {isOutOfStock && (
                                                <div style={{
                                                    position: 'absolute',
                                                    inset: 0,
                                                    background: 'rgba(15, 23, 42, 0.6)',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center'
                                                }}>
                                                    <span style={{ background: '#FFF', color: '#0F172A', fontSize: '10px', fontWeight: '900', padding: '4px 8px', borderRadius: '10px', textTransform: 'uppercase' }}>
                                                        Out of Stock
                                                    </span>
                                                </div>
                                            )}
                                        </div>

                                        {/* Product Title */}
                                        <h3 style={{
                                            fontSize: '13px',
                                            fontWeight: '700',
                                            color: COLORS.TEXT_MAIN,
                                            margin: '0 0 8px 0',
                                            lineHeight: '1.3',
                                            display: '-webkit-box',
                                            WebkitLineClamp: 2,
                                            WebkitBoxOrient: 'vertical',
                                            overflow: 'hidden'
                                        }}>
                                            {name}
                                        </h3>
                                        {(() => {
                                            const cardSizes = getSizeEntriesForItem(item).filter(s => s.stock > 0);
                                            if (cardSizes.length === 0) return null;
                                            return (
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '8px' }}>
                                                    {cardSizes.slice(0, 4).map(s => (
                                                        <span key={s.size} style={{
                                                            fontSize: '10px',
                                                            fontWeight: '700',
                                                            padding: '2px 6px',
                                                            borderRadius: '6px',
                                                            background: '#EFF6FF',
                                                            color: '#1E40AF',
                                                            border: '1px solid #BFDBFE'
                                                        }}>
                                                            {s.size.replace(/^(Men|Women|Kids|Junior|Infant)\s+/i, '')}
                                                        </span>
                                                    ))}
                                                    {cardSizes.length > 4 && (
                                                        <span style={{ fontSize: '10px', fontWeight: '700', color: '#64748B' }}>+{cardSizes.length - 4}</span>
                                                    )}
                                                </div>
                                            );
                                        })()}
                                    </div>

                                    {/* Card Footer: Price & Add Button */}
                                    <div style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        paddingTop: '8px',
                                        borderTop: `1px solid ${COLORS.BORDER}`
                                    }}>
                                        <div>
                                            <span style={{ fontSize: '15px', fontWeight: '900', color: COLORS.TEXT_MAIN }}>
                                                ₹{discountedPrice}
                                            </span>
                                            {discount > 0 && (
                                                <span style={{ fontSize: '11px', color: '#94A3B8', textDecoration: 'lineThrough', marginLeft: '4px' }}>
                                                    ₹{price}
                                                </span>
                                            )}
                                        </div>

                                        <button
                                            disabled={isOutOfStock || !isOpen}
                                            onClick={(e) => handleAddToCart(e, item)}
                                            style={{
                                                padding: '6px 12px',
                                                borderRadius: '10px',
                                                fontSize: '11px',
                                                fontWeight: '800',
                                                border: 'none',
                                                cursor: (isOutOfStock || !isOpen) ? 'not-allowed' : 'pointer',
                                                background: (isOutOfStock || !isOpen)
                                                    ? '#F1F5F9'
                                                    : addingToCartId === 'success-' + itemId
                                                    ? '#16A34A'
                                                    : '#0F172A',
                                                color: (isOutOfStock || !isOpen) ? '#94A3B8' : '#FFF',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '4px',
                                                transition: 'all 0.2s'
                                            }}
                                        >
                                            {addingToCartId === itemId ? (
                                                <span style={{ width: '12px', height: '12px', border: '2px solid #FFF', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
                                            ) : addingToCartId === 'success-' + itemId ? (
                                                <>
                                                    <Check style={{ width: '12px', height: '12px' }} />
                                                    <span>Added</span>
                                                </>
                                            ) : (
                                                <>
                                                    <Plus style={{ width: '12px', height: '12px' }} />
                                                    <span>Add</span>
                                                </>
                                            )}
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </section>

            {/* 6. REVIEWS & RATINGS SECTION */}
            <section style={{
                background: '#FFFFFF',
                borderRadius: '24px',
                padding: '24px',
                border: `1px solid ${COLORS.BORDER}`,
                boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
                marginBottom: '40px'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px', flexWrap: 'wrap', gap: '10px' }}>
                    <div>
                        <h2 style={{ fontSize: '20px', fontWeight: '900', color: COLORS.TEXT_MAIN, margin: '0 0 4px 0' }}>Customer Reviews</h2>
                        <p style={{ fontSize: '13px', color: COLORS.TEXT_MUTED, margin: 0 }}>Real feedback from verified buyers</p>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: '#FEF3C7', border: '1px solid #FDE68A', padding: '6px 12px', borderRadius: '12px' }}>
                        <Star style={{ width: '16px', height: '16px', fill: '#F59E0B', color: '#F59E0B' }} />
                        <span style={{ fontSize: '14px', fontWeight: '900', color: '#92400E' }}>
                            {shop.reviews && shop.reviews.length ? (
                                (shop.reviews.reduce((acc, r) => acc + (r.ratings || 5), 0) / shop.reviews.length).toFixed(1)
                            ) : '5.0'}
                        </span>
                        <span style={{ fontSize: '12px', color: '#B45309' }}>({shop.reviews ? shop.reviews.length : 0})</span>
                    </div>
                </div>

                {/* Review Form */}
                <form onSubmit={handleSubmitReview} style={{ background: '#F8FAFC', padding: '16px', borderRadius: '16px', border: `1px solid ${COLORS.BORDER}`, marginBottom: '20px' }}>
                    <div style={{ fontSize: '13px', fontWeight: '800', color: COLORS.TEXT_MAIN, marginBottom: '8px' }}>Leave a Rating & Review</div>
                    <div style={{ display: 'flex', gap: '4px', marginBottom: '12px' }}>
                        {[1, 2, 3, 4, 5].map((star) => (
                            <button
                                type="button"
                                key={star}
                                onClick={() => setReviewRating(star)}
                                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px' }}
                            >
                                <Star style={{ width: '20px', height: '20px', fill: star <= reviewRating ? '#F59E0B' : 'none', color: star <= reviewRating ? '#F59E0B' : '#CBD5E1' }} />
                            </button>
                        ))}
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                        <input
                            type="text"
                            value={reviewComment}
                            onChange={(e) => setReviewComment(e.target.value)}
                            placeholder="Write your experience with this shop..."
                            style={{ flex: 1, padding: '10px 14px', borderRadius: '10px', border: `1px solid ${COLORS.BORDER}`, outline: 'none', fontSize: '13px' }}
                        />
                        <button
                            type="submit"
                            disabled={submittingReview || !reviewComment.trim()}
                            style={{ background: '#0F172A', color: '#FFF', border: 'none', padding: '10px 18px', borderRadius: '10px', fontSize: '13px', fontWeight: '700', cursor: 'pointer' }}
                        >
                            {submittingReview ? 'Posting...' : 'Submit'}
                        </button>
                    </div>
                </form>

                {/* Reviews List */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {shop.reviews && shop.reviews.length > 0 ? (
                        shop.reviews.slice(0, 5).map((rev, i) => (
                            <div key={i} style={{ padding: '12px 14px', background: '#F8FAFC', borderRadius: '14px', border: `1px solid ${COLORS.BORDER}` }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                                    <span style={{ fontSize: '13px', fontWeight: '700', color: COLORS.TEXT_MAIN }}>{rev.author?.name || 'Customer'}</span>
                                    <div style={{ display: 'flex' }}>
                                        {Array.from({ length: rev.ratings || 5 }).map((_, rIdx) => (
                                            <Star key={rIdx} style={{ width: '12px', height: '12px', fill: '#F59E0B', color: '#F59E0B' }} />
                                        ))}
                                    </div>
                                </div>
                                <p style={{ fontSize: '12px', color: '#475569', margin: 0 }}>{rev.comment || 'Great quality and fast service!'}</p>
                            </div>
                        ))
                    ) : (
                        <p style={{ color: COLORS.TEXT_MUTED, fontSize: '13px', fontStyle: 'italic', margin: 0 }}>No reviews yet. Be the first to review!</p>
                    )}
                </div>
            </section>

            {/* ITEM DETAIL QUICK-VIEW MODAL */}
            {selectedItem && (
                <div 
                    onClick={() => setSelectedItem(null)}
                    style={{ position: 'fixed', inset: 0, zIndex: 1050, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', paddingBottom: 'calc(16px + env(safe-area-inset-bottom, 0px))' }}
                >
                    <div 
                        onClick={(e) => e.stopPropagation()}
                        style={{ background: '#FFF', borderRadius: '24px', maxWidth: '440px', width: '100%', maxHeight: '90vh', overflowY: 'auto', WebkitOverflowScrolling: 'touch', boxShadow: '0 20px 40px rgba(0,0,0,0.25)', position: 'relative' }}
                    >
                        <button
                            onClick={() => setSelectedItem(null)}
                            style={{ position: 'absolute', top: '12px', right: '12px', zIndex: 10, width: '32px', height: '32px', borderRadius: '50%', background: 'rgba(255,255,255,0.85)', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                        >
                            <X style={{ width: '16px', height: '16px', color: COLORS.TEXT_MAIN }} />
                        </button>

                        {/* Modal Image */}
                        <div style={{ width: '100%', aspectRatio: '1.2', background: '#F8FAFC', position: 'relative' }}>
                            {(() => {
                                const prod = selectedItem.product || selectedItem;
                                const img = (prod.img && prod.img.url) ? prod.img.url : (selectedItem.img && selectedItem.img.url ? selectedItem.img.url : null);
                                return img ? (
                                    <img src={img} alt={prod.name || 'Item'} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                ) : (
                                    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94A3B8' }}>
                                        <ShoppingBag style={{ width: '48px', height: '48px' }} />
                                    </div>
                                );
                            })()}
                        </div>

                        {/* Modal Body */}
                        <div style={{ padding: '20px' }}>
                            {(() => {
                                const prod = selectedItem.product || selectedItem;
                                const name = prod.name || selectedItem.name;
                                const price = selectedItem.price || 0;
                                const discount = selectedItem.discount || 0;
                                const discountedPrice = discount > 0 ? Math.round(price * (1 - discount / 100)) : price;
                                const desc = prod.description || selectedItem.description || 'Authentic quality product from ' + shop.shopName;
                                const modalSizes = getSizeEntriesForItem(selectedItem);
                                const activeSizeEntry = modalSizes.find(s => s.size === selectedSize);
                                const maxQty = modalSizes.length > 0
                                    ? (activeSizeEntry ? activeSizeEntry.stock : 0)
                                    : (Number(selectedItem.quantity) || 99);
                                const canAdd = isOpen && (modalSizes.length === 0 || (Boolean(selectedSize) && maxQty > 0));

                                return (
                                    <>
                                        <h3 style={{ fontSize: '18px', fontWeight: '800', color: COLORS.TEXT_MAIN, margin: '0 0 6px 0' }}>{name}</h3>
                                        <p style={{ fontSize: '13px', color: COLORS.TEXT_MUTED, margin: '0 0 14px 0', lineHeight: '1.4' }}>{desc}</p>

                                        {modalSizes.length > 0 && (
                                            <div style={{ marginBottom: '16px' }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                                    <span style={{ fontSize: '12px', fontWeight: '800', color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Select Size</span>
                                                    {activeSizeEntry && (
                                                        <span style={{ fontSize: '11px', fontWeight: '700', color: activeSizeEntry.stock > 0 ? '#15803D' : '#DC2626' }}>
                                                            {activeSizeEntry.stock > 0 ? `${activeSizeEntry.stock} available in ${activeSizeEntry.size}` : 'Out of Stock'}
                                                        </span>
                                                    )}
                                                </div>
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                                    {modalSizes.map((entry) => {
                                                        const isSel = selectedSize === entry.size;
                                                        const disabled = entry.stock <= 0;
                                                        return (
                                                            <button
                                                                key={entry.size}
                                                                type="button"
                                                                disabled={disabled}
                                                                aria-pressed={isSel}
                                                                onClick={() => {
                                                                    setSelectedSize(entry.size);
                                                                    setItemQuantity(q => Math.min(q, Math.max(1, entry.stock)));
                                                                }}
                                                                style={{
                                                                    padding: '7px 12px',
                                                                    borderRadius: '10px',
                                                                    fontSize: '12px',
                                                                    fontWeight: '700',
                                                                    cursor: disabled ? 'not-allowed' : 'pointer',
                                                                    border: isSel ? '2px solid #0F172A' : '1px solid #CBD5E1',
                                                                    background: disabled ? '#F1F5F9' : (isSel ? '#0F172A' : '#FFFFFF'),
                                                                    color: disabled ? '#94A3B8' : (isSel ? '#FFFFFF' : '#1E293B'),
                                                                    textDecoration: disabled ? 'line-through' : 'none',
                                                                    opacity: disabled ? 0.65 : 1
                                                                }}
                                                            >
                                                                {entry.size}
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        )}
                                        
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
                                            <div>
                                                <span style={{ fontSize: '22px', fontWeight: '900', color: COLORS.TEXT_MAIN }}>₹{discountedPrice * itemQuantity}</span>
                                                {discount > 0 && (
                                                    <span style={{ fontSize: '13px', color: '#94A3B8', textDecoration: 'lineThrough', marginLeft: '6px' }}>₹{price * itemQuantity}</span>
                                                )}
                                            </div>

                                            {/* Quantity Picker */}
                                            <div style={{ display: 'flex', alignItems: 'center', border: `1px solid ${COLORS.BORDER}`, borderRadius: '12px', overflow: 'hidden', background: '#F8FAFC' }}>
                                                <button
                                                    onClick={() => setItemQuantity(q => Math.max(1, q - 1))}
                                                    style={{ width: '32px', height: '32px', border: 'none', background: 'transparent', cursor: 'pointer', fontWeight: '700', fontSize: '16px' }}
                                                >
                                                    -
                                                </button>
                                                <span style={{ width: '32px', textAlign: 'center', fontWeight: '700', fontSize: '14px' }}>{itemQuantity}</span>
                                                <button
                                                    onClick={() => setItemQuantity(q => Math.min(maxQty || 99, q + 1))}
                                                    style={{ width: '32px', height: '32px', border: 'none', background: 'transparent', cursor: 'pointer', fontWeight: '700', fontSize: '16px' }}
                                                >
                                                    +
                                                </button>
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', gap: '10px', width: '100%' }}>
                                            <button
                                                type="button"
                                                disabled={!canAdd}
                                                onClick={async (e) => {
                                                    const ok = await handleAddToCart(e, selectedItem, itemQuantity, selectedSize);
                                                    if (ok) setSelectedItem(null);
                                                }}
                                                style={{
                                                    flex: 1,
                                                    padding: '14px 12px',
                                                    borderRadius: '14px',
                                                    background: canAdd ? '#0F172A' : '#E2E8F0',
                                                    color: canAdd ? '#FFF' : '#94A3B8',
                                                    border: 'none',
                                                    fontWeight: '800',
                                                    fontSize: '13px',
                                                    cursor: canAdd ? 'pointer' : 'not-allowed',
                                                    touchAction: 'manipulation',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '6px'
                                                }}
                                            >
                                                <ShoppingBag style={{ width: '16px', height: '16px' }} />
                                                {!isOpen
                                                    ? 'Shop Closed'
                                                    : (modalSizes.length > 0 && !selectedSize
                                                        ? 'Out of Stock'
                                                        : `Add • ₹${discountedPrice * itemQuantity}`)}
                                            </button>
                                            <button
                                                type="button"
                                                disabled={!canAdd}
                                                onClick={async (e) => {
                                                    const ok = await handleAddToCart(e, selectedItem, itemQuantity, selectedSize);
                                                    if (ok) window.location.href = '/api/cart';
                                                }}
                                                style={{
                                                    flex: 1,
                                                    padding: '14px 12px',
                                                    borderRadius: '14px',
                                                    background: canAdd ? '#F59E0B' : '#E2E8F0',
                                                    color: canAdd ? '#0F172A' : '#94A3B8',
                                                    border: 'none',
                                                    fontWeight: '800',
                                                    fontSize: '13px',
                                                    cursor: canAdd ? 'pointer' : 'not-allowed',
                                                    touchAction: 'manipulation',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    gap: '6px'
                                                }}
                                            >
                                                Buy Now
                                            </button>
                                        </div>
                                    </>
                                );
                            })()}
                        </div>
                    </div>
                </div>
            )}

            {/* OWNER BANNER MANAGEMENT MODAL */}
            {isOwner && showBannerModal && (
                <div 
                    onClick={() => setShowBannerModal(false)}
                    style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}
                >
                    <div 
                        onClick={(e) => e.stopPropagation()}
                        style={{ background: '#FFF', borderRadius: '24px', maxWidth: '540px', width: '100%', padding: '24px', maxHeight: '85vh', overflowY: 'auto' }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', paddingBottom: '12px', borderBottom: `1px solid ${COLORS.BORDER}` }}>
                            <div>
                                <h3 style={{ fontSize: '18px', fontWeight: '800', color: COLORS.TEXT_MAIN, margin: '0 0 2px 0' }}>Manage Shop Banners</h3>
                                <p style={{ fontSize: '12px', color: COLORS.TEXT_MUTED, margin: 0 }}>Upload up to 10 promotional banners for your storefront</p>
                            </div>
                            <button onClick={() => setShowBannerModal(false)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94A3B8' }}>
                                <X style={{ width: '20px', height: '20px' }} />
                            </button>
                        </div>

                        {/* Existing Banners */}
                        <div style={{ marginBottom: '20px' }}>
                            <div style={{ fontSize: '12px', fontWeight: '800', color: COLORS.TEXT_MAIN, marginBottom: '8px', textTransform: 'uppercase' }}>
                                Active Banners ({banners.length}/10)
                            </div>
                            {banners.length === 0 ? (
                                <p style={{ fontSize: '13px', color: '#94A3B8', textAlign: 'center', padding: '20px', background: '#F8FAFC', borderRadius: '12px' }}>
                                    No banners uploaded yet. Upload your first banner below!
                                </p>
                            ) : (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
                                    {banners.map((b, idx) => (
                                        <div key={idx} style={{ position: 'relative', borderRadius: '12px', overflow: 'hidden', aspectRatio: '16/9', border: `1px solid ${COLORS.BORDER}` }}>
                                            <img src={b.url} alt={`Banner ${idx + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                            <button
                                                onClick={() => handleDeleteBanner(idx)}
                                                style={{ position: 'absolute', top: '4px', right: '4px', background: '#EF4444', color: '#FFF', border: 'none', borderRadius: '50%', width: '24px', height: '24px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                                                title="Delete Banner"
                                            >
                                                <Trash2 style={{ width: '12px', height: '12px' }} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* Upload Button */}
                        {banners.length < 10 && (
                            <div style={{ padding: '20px', border: '2px dashed #CBD5E1', borderRadius: '16px', textAlign: 'center', background: '#F8FAFC' }}>
                                <input
                                    type="file"
                                    ref={fileInputRef}
                                    multiple
                                    accept="image/*"
                                    onChange={handleBannerUpload}
                                    style={{ display: 'none' }}
                                    id="bannerFileInput"
                                />
                                <label 
                                    htmlFor="bannerFileInput"
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: COLORS.PRIMARY, color: '#FFF', padding: '10px 20px', borderRadius: '12px', fontSize: '13px', fontWeight: '800', cursor: 'pointer' }}
                                >
                                    <Plus style={{ width: '16px', height: '16px' }} />
                                    {uploadingBanners ? 'Uploading...' : 'Upload New Banner(s)'}
                                </label>
                                <p style={{ fontSize: '11px', color: '#94A3B8', marginTop: '8px', margin: '8px 0 0 0' }}>
                                    PNG, JPG, WebP. Recommended ratio: 16:9 or 21:9.
                                </p>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* SHOP PROFILE DETAILS & QR CODE POPUP MODAL */}
            {showShopInfoModal && (
                <div 
                    onClick={() => setShowShopInfoModal(false)}
                    style={{
                        position: 'fixed',
                        inset: 0,
                        zIndex: 1000,
                        background: 'rgba(0,0,0,0.65)',
                        backdropFilter: 'blur(6px)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '16px'
                    }}
                >
                    <div 
                        onClick={(e) => e.stopPropagation()}
                        style={{
                            background: '#FFF',
                            borderRadius: '24px',
                            maxWidth: '460px',
                            width: '100%',
                            maxHeight: '90vh',
                            overflowY: 'auto',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                            position: 'relative',
                            padding: '24px',
                            boxSizing: 'border-box'
                        }}
                    >
                        {/* Close Button */}
                        <button
                            onClick={() => setShowShopInfoModal(false)}
                            style={{
                                position: 'absolute',
                                top: '16px',
                                right: '16px',
                                width: '32px',
                                height: '32px',
                                borderRadius: '50%',
                                background: '#F1F5F9',
                                border: 'none',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                                color: COLORS.TEXT_MAIN
                            }}
                        >
                            <X style={{ width: '18px', height: '18px' }} />
                        </button>

                        {/* Shop Header Info */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '18px' }}>
                            <div style={{
                                width: '64px',
                                height: '64px',
                                borderRadius: '50%',
                                border: `2px solid ${COLORS.BORDER}`,
                                overflow: 'hidden',
                                flexShrink: 0
                            }}>
                                {shopLogo ? (
                                    <img src={shopLogo} alt={shop.shopName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                ) : (
                                    <div style={{ width: '100%', height: '100%', background: COLORS.PRIMARY, color: '#FFF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '900', fontSize: '24px' }}>
                                        {(shop.shopName || 'S').charAt(0).toUpperCase()}
                                    </div>
                                )}
                            </div>
                            <div>
                                <span style={{ fontSize: '11px', fontWeight: '700', color: COLORS.PRIMARY, background: COLORS.PRIMARY_LIGHT, padding: '2px 8px', borderRadius: '6px' }}>
                                    {shop.category || 'Store'}
                                </span>
                                <h3 style={{ fontSize: '19px', fontWeight: '900', color: COLORS.TEXT_MAIN, margin: '4px 0 2px 0' }}>
                                    {shop.shopName}
                                </h3>
                                <div style={{ fontSize: '12px', color: COLORS.TEXT_MUTED }}>
                                    {isOpen ? '🟢 Open Now' : '🔴 Closed'}
                                </div>
                            </div>
                        </div>

                        {/* QR Code Section */}
                        <div style={{
                            background: '#F8FAFC',
                            borderRadius: '18px',
                            padding: '16px',
                            border: `1px solid ${COLORS.BORDER}`,
                            textAlign: 'center',
                            marginBottom: '18px'
                        }}>
                            <div style={{ fontSize: '12px', fontWeight: '800', color: COLORS.TEXT_MAIN, marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                Shop QR Code
                            </div>
                            <div style={{
                                display: 'inline-block',
                                background: '#FFF',
                                padding: '10px',
                                borderRadius: '16px',
                                border: `1px solid ${COLORS.BORDER}`,
                                boxShadow: '0 4px 10px rgba(0,0,0,0.04)'
                            }}>
                                <img 
                                    src={`https://api.qrserver.com/v1/create-qr-code/?size=170x170&margin=4&data=${encodeURIComponent(typeof window !== 'undefined' ? window.location.href : '')}`}
                                    alt={`QR code for ${shop.shopName}`}
                                    style={{ width: '150px', height: '150px', display: 'block' }}
                                />
                            </div>
                            <p style={{ fontSize: '11px', color: COLORS.TEXT_MUTED, margin: '8px 0 0 0' }}>
                                Scan with any phone camera to view or share this shop
                            </p>
                        </div>

                        {/* Share Link Box */}
                        <div style={{ marginBottom: '18px' }}>
                            <div style={{ fontSize: '12px', fontWeight: '800', color: COLORS.TEXT_MAIN, marginBottom: '6px' }}>
                                Share Shop Link
                            </div>
                            <div style={{ display: 'flex', gap: '8px' }}>
                                <input 
                                    type="text" 
                                    readOnly 
                                    value={typeof window !== 'undefined' ? window.location.href : ''}
                                    style={{
                                        flex: 1,
                                        padding: '8px 12px',
                                        borderRadius: '10px',
                                        border: `1px solid ${COLORS.BORDER}`,
                                        background: '#F8FAFC',
                                        fontSize: '12px',
                                        color: COLORS.TEXT_MUTED,
                                        outline: 'none'
                                    }}
                                />
                                <button
                                    onClick={() => {
                                        if (typeof window !== 'undefined') {
                                            navigator.clipboard.writeText(window.location.href);
                                            setCopiedLink(true);
                                            setTimeout(() => setCopiedLink(false), 2000);
                                        }
                                    }}
                                    style={{
                                        background: copiedLink ? '#16A34A' : '#0F172A',
                                        color: '#FFF',
                                        border: 'none',
                                        padding: '8px 14px',
                                        borderRadius: '10px',
                                        fontSize: '12px',
                                        fontWeight: '700',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        transition: 'background 0.2s'
                                    }}
                                >
                                    {copiedLink ? <Check style={{ width: '14px', height: '14px' }} /> : <Share2 style={{ width: '14px', height: '14px' }} />}
                                    {copiedLink ? 'Copied!' : 'Copy'}
                                </button>
                                {typeof navigator !== 'undefined' && navigator.share && (
                                    <button
                                        onClick={handleShare}
                                        style={{
                                            background: COLORS.PRIMARY,
                                            color: '#FFF',
                                            border: 'none',
                                            padding: '8px 12px',
                                            borderRadius: '10px',
                                            fontSize: '12px',
                                            fontWeight: '700',
                                            cursor: 'pointer'
                                        }}
                                        title="Share via other apps"
                                    >
                                        Share
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Shop Details Info */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', paddingTop: '14px', borderTop: `1px solid ${COLORS.BORDER}` }}>
                            {/* Description */}
                            <div>
                                <div style={{ fontSize: '11px', fontWeight: '800', color: COLORS.TEXT_MUTED, textTransform: 'uppercase', marginBottom: '2px' }}>
                                    About
                                </div>
                                <div style={{ fontSize: '13px', color: COLORS.TEXT_MAIN, lineHeight: '1.4' }}>
                                    {shop.shopDescription || 'No description provided.'}
                                </div>
                            </div>

                            {/* Timings */}
                            {shop.openingTime && shop.closingTime && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: COLORS.TEXT_MAIN }}>
                                    <Clock style={{ width: '15px', height: '15px', color: '#94A3B8' }} />
                                    <span><strong>Timings:</strong> {shop.openingTime} - {shop.closingTime}</span>
                                </div>
                            )}

                            {/* Location */}
                            {shop.location && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: COLORS.TEXT_MAIN }}>
                                    <MapPin style={{ width: '15px', height: '15px', color: '#94A3B8' }} />
                                    <span><strong>Address:</strong> {shop.location}</span>
                                </div>
                            )}

                            {/* Contact Actions */}
                            {ownerPhone && (
                                <div style={{ display: 'flex', gap: '10px', marginTop: '8px' }}>
                                    <a
                                        href={`tel:${ownerPhone}`}
                                        style={{
                                            flex: 1,
                                            padding: '10px',
                                            borderRadius: '12px',
                                            background: COLORS.PRIMARY,
                                            color: '#FFF',
                                            textDecoration: 'none',
                                            textAlign: 'center',
                                            fontWeight: '700',
                                            fontSize: '13px',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: '6px'
                                        }}
                                    >
                                        <Phone style={{ width: '15px', height: '15px' }} /> Call Shop
                                    </a>
                                    <a
                                        href={`https://wa.me/91${ownerPhone}?text=Hello%20${encodeURIComponent(shop.shopName)},%20I%20am%20browsing%20your%20store%20on%20PASR.`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        style={{
                                            flex: 1,
                                            padding: '10px',
                                            borderRadius: '12px',
                                            background: '#25D366',
                                            color: '#FFF',
                                            textDecoration: 'none',
                                            textAlign: 'center',
                                            fontWeight: '700',
                                            fontSize: '13px',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: '6px'
                                        }}
                                    >
                                        <MessageCircle style={{ width: '15px', height: '15px' }} /> WhatsApp
                                    </a>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
