import React from 'react';
import { createRoot } from 'react-dom/client';
import NavbarSearch from './components/NavbarSearch';
import HomePage from './pages/HomePage';
import ShopItemsPage from './pages/ShopItemsPage';
import ServicePage from './pages/ServicePage';

// Mount Navbar Search
const searchMount = document.getElementById('react-navbar-search');
if (searchMount) {
  const root = createRoot(searchMount);
  const urlParams = new URLSearchParams(window.location.search);
  const initialQuery = urlParams.get('q') || '';
  root.render(<NavbarSearch initialQuery={initialQuery} />);
}

// Mount Homepage
const homeMount = document.getElementById('react-homepage');
if (homeMount) {
  const root = createRoot(homeMount);
  const isLoggedIn = homeMount.dataset.isLoggedIn === 'true';
  const lat = homeMount.dataset.lat;
  const lon = homeMount.dataset.lon;
  const bazaarName = homeMount.dataset.bazaarName;
  root.render(<HomePage isLoggedIn={isLoggedIn} initialLat={lat} initialLon={lon} initialBazaarName={bazaarName} />);
}

// Mount Shop Items Page
const shopItemsMount = document.getElementById('react-shop-items');
if (shopItemsMount) {
  const root = createRoot(shopItemsMount);
  const isLoggedIn = shopItemsMount.dataset.isLoggedIn === 'true';
  root.render(<ShopItemsPage isLoggedIn={isLoggedIn} />);
}

// Mount Service Page
const serviceMount = document.getElementById('react-service-page');
if (serviceMount) {
  const root = createRoot(serviceMount);
  const isLoggedIn = serviceMount.dataset.isLoggedIn === 'true';
  const lat = serviceMount.dataset.lat;
  const lon = serviceMount.dataset.lon;
  root.render(<ServicePage isLoggedIn={isLoggedIn} initialLat={lat} initialLon={lon} />);
}

// Mount Shop Detail Storefront Page
import ShopDetailPage from './pages/ShopDetailPage';
import RewardsPage from './pages/RewardsPage';
const shopDetailMount = document.getElementById('react-shop-detail');
if (shopDetailMount) {
  const root = createRoot(shopDetailMount);
  const shopId = shopDetailMount.dataset.shopId;
  const isLoggedIn = shopDetailMount.dataset.isLoggedIn === 'true';
  const isOwner = shopDetailMount.dataset.isOwner === 'true';
  root.render(<ShopDetailPage shopId={shopId} isLoggedIn={isLoggedIn} isOwner={isOwner} />);
}

// Mount Rewards & Scratch Cards Page
const rewardsMount = document.getElementById('react-rewards-page');
if (rewardsMount) {
  const root = createRoot(rewardsMount);
  const isLoggedIn = rewardsMount.dataset.isLoggedIn === 'true';
  root.render(<RewardsPage isLoggedIn={isLoggedIn} />);
}
