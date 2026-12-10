const { FUEL_COST_PER_KM_ONE_WAY, RATE_PER_KM = 5, MAX_DELIVERY_DISTANCE = 100 } = require('../config/deliveryPricingConfig');

const FOOD_MIN_HOME_DELIVERY_AMOUNT = 100;
const FOOD_BASE_RANGE_KM = 2;
const FOOD_OVER_2KM_RATE_PER_KM = 10;
const NIGHT_FOOD_SURCHARGE = 10;

const FOOD_SHOP_CATEGORIES = new Set([
    'restaurant',
    'dhaba',
    'bakery',
    'sweet shop',
    'sweets & bakery',
    'non-veg',
    'fast food',
    'cafe',
    'food',
    'food & beverages',
    'ice cream'
]);

const FOOD_ITEM_CATEGORY_REGEX = /\b(restaurant|dhaba|fast\s*food|veg\s*dishes|non[- ]?veg(?:\s*dishes)?|chinese|south\s*indian|biryani|pizza|burger|momo|momos|chowmein|rolls?|chaat|sweets?|mithai|desserts?|ice\s*cream|kulfi|pastry|pastries|cake|bakery|tiffin|meals?|thali)\b/i;

const QUICK_OR_PERISHABLE_REGEX = /\b(ice\s*cream|kulfi|gelato|sorbet|sundae|frozen\s*dessert|pastry|pastries|cake)\b/i;

function isFoodShopCategory(category) {
    const clean = String(category || '').trim().toLowerCase();
    return FOOD_SHOP_CATEGORIES.has(clean);
}

function isFoodOrderItem(item) {
    if (!item) return false;
    if (item.isFoodOrder === true || item.isFoodShop === true) return true;
    const shopCat = String(item.shopCategory || '').trim();
    if (shopCat && isFoodShopCategory(shopCat)) return true;
    const itemCat = String(item.itemCategory || item.category || '');
    return FOOD_ITEM_CATEGORY_REGEX.test(itemCat);
}

function isQuickOrPerishableItem(item) {
    if (!item) return false;
    if (item.deliveryCategory === 'quick' || item.deliveryType === 'instant') return true;
    const cat = String(item.itemCategory || item.category || '');
    const name = String(item.name || item.productName || '');
    return QUICK_OR_PERISHABLE_REGEX.test(cat) || QUICK_OR_PERISHABLE_REGEX.test(name);
}

/**
 * Returns true during night food-delivery hours: 9:00 PM to 9:00 AM IST (istHour >= 21 || istHour < 9).
 */
function isNightDeliveryWindow(now = new Date()) {
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const istDate = new Date(now.getTime() + istOffsetMs);
    const istHour = istDate.getUTCHours();
    return istHour >= 21 || istHour < 9;
}

/**
 * Evaluates food-delivery minimum order, night delivery eligibility, & free-delivery rules.
 * - Food categories require minimum ₹100 subtotal for Home Delivery (other categories have no minimum).
 * - Food categories and urgent/quick/ice-cream items never qualify for Free Home Delivery regardless of order total.
 * - Food orders allow Home Delivery in the night (9 PM - 9 AM IST) with +₹10 night surcharge, and ₹10/km beyond 2 km.
 */
function evaluateDeliveryPolicy({ shop, dbItems = [], cartItems = [], subtotalAmount = 0, now = new Date() } = {}) {
    const isFoodShop = isFoodShopCategory(shop?.category);
    const isFoodOrder =
        isFoodShop ||
        dbItems.some(isFoodOrderItem) ||
        cartItems.some(isFoodOrderItem);
    const isNightHours = isNightDeliveryWindow(now);
    const hasQuickOrIceCreamItem =
        dbItems.some(isQuickOrPerishableItem) ||
        cartItems.some(isQuickOrPerishableItem);

    const shopAllowsFreeDelivery = !shop || shop.allowFreeDelivery !== false;
    const allowFreeDelivery = shopAllowsFreeDelivery && !isFoodShop && !hasQuickOrIceCreamItem;

    const minOrderAmount = isFoodShop ? FOOD_MIN_HOME_DELIVERY_AMOUNT : 0;
    const numericSubtotal = Number(subtotalAmount) || 0;
    const meetsMinimumOrder = numericSubtotal >= minOrderAmount;
    const minOrderShortfall = meetsMinimumOrder ? 0 : Math.ceil(minOrderAmount - numericSubtotal);
    const minOrderErrorMessage = !meetsMinimumOrder
        ? `Minimum order for food home delivery is ₹${minOrderAmount}. Please add at least ₹${minOrderAmount} worth of items (₹${minOrderShortfall} more) to proceed.`
        : null;

    return {
        isFoodShop,
        isFoodOrder,
        isNightHours,
        allowNightDelivery: isFoodOrder,
        hasQuickOrIceCreamItem,
        allowFreeDelivery,
        minOrderAmount,
        meetsMinimumOrder,
        minOrderShortfall,
        minOrderErrorMessage
    };
}

/**
 * Calculates delivery pricing breakdown from the Bazaar hub.
 * Standard orders: flat ₹5 per km (rounded up to whole km).
 * Food orders (`options.isFoodOrder === true`):
 *  - Within 2 km (`distanceKm <= 2`): ₹5 per km (usual)
 *  - More than 2 km (`distanceKm > 2`): ₹10 per km for each kilometer
 *  - Night window (9 PM - 9 AM IST, `options.isNightHours === true`): +₹10 extra night charge
 *
 * @param {number} distanceKm - The distance in kilometers between the shop/bazaar hub and customer.
 * @param {number|null} selectedCharge - Optional higher customer-selected charge.
 * @param {object} options - Optional `{ isFoodOrder, isNightHours }`.
 * @returns {object} Pricing breakdown including customer charge, partner earning, and metadata.
 */
function calculateDeliveryPricing(distanceKm, selectedCharge = null, options = {}) {
    // 1. Validate inputs
    if (typeof distanceKm !== 'number' || isNaN(distanceKm) || distanceKm < 0) {
        throw new Error("Invalid distance provided.");
    }

    const isFoodOrder = Boolean(options && options.isFoodOrder);
    const isNightHours = Boolean(options && options.isNightHours);

    // Treat 0 distance (same location or very close) as 0.1 km minimum
    if (distanceKm === 0) distanceKm = 0.1;

    // 2. Auto-round distance up (e.g. 1.2 -> 2 km, minimum 1 km)
    const roundedDistance = Math.max(1, Math.ceil(distanceKm));

    // 3. Per-km rate: ₹5/km default; for food orders strictly > 2 km, ₹10/km
    const ratePerKm = (isFoodOrder && distanceKm > FOOD_BASE_RANGE_KM)
        ? FOOD_OVER_2KM_RATE_PER_KM
        : RATE_PER_KM;
    const distanceCharge = roundedDistance * ratePerKm;

    // 4. Night surcharge (+₹10 strictly for food orders during 9 PM - 9 AM IST)
    const nightCharge = (isFoodOrder && isNightHours) ? NIGHT_FOOD_SURCHARGE : 0;

    const standardCharge = distanceCharge + nightCharge;
    const customerChargeOptions = [standardCharge];

    let customerCharge = standardCharge;
    if (selectedCharge !== null && Number(selectedCharge) >= standardCharge) {
        customerCharge = Number(selectedCharge);
    }

    // PASR Commission: ₹2 for 1km, ₹3 for 2km, flat ₹5 for >=3km
    const pasrCommission = roundedDistance <= 1 ? 2 : (roundedDistance <= 2 ? 3 : 5);

    // Partner Earnings calculation
    const partnerEarning = customerCharge - pasrCommission;

    // Estimated Fuel Cost Calculation = (Distance x 2 (Round Trip)) x (Cost Per Km)
    const estimatedFuelCost = roundedDistance * 2 * FUEL_COST_PER_KM_ONE_WAY;

    // Partner Profit
    const partnerProfit = partnerEarning - estimatedFuelCost;

    // Dynamic Free delivery threshold (Only eligible for non-food <= 5 km)
    const freeDeliveryThreshold = (!isFoodOrder && roundedDistance <= 5)
        ? Math.max(150, 150 + (roundedDistance - 1) * 50)
        : null;

    return {
        distance: roundedDistance,        // The rounded distance used for calculation
        rawDistance: Number(distanceKm.toFixed(2)), // Original precise distance
        ratePerKm,
        distanceCharge,
        nightCharge,
        isFoodOrder,
        isNightHours,
        customerChargeOptions,            // Array of selectable delivery charges
        customerCharge,                   // The effective customer charge used
        freeDeliveryThreshold,            // Threshold for free delivery (null if > 5km or food)
        pasrCommission,
        partnerEarning,
        estimatedFuelCost,
        partnerProfit
    };
}

module.exports = {
    FOOD_MIN_HOME_DELIVERY_AMOUNT,
    FOOD_BASE_RANGE_KM,
    FOOD_OVER_2KM_RATE_PER_KM,
    NIGHT_FOOD_SURCHARGE,
    isFoodShopCategory,
    isFoodOrderItem,
    isQuickOrPerishableItem,
    isNightDeliveryWindow,
    evaluateDeliveryPolicy,
    calculateDeliveryPricing
};
