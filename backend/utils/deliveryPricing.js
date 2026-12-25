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
function isNightDeliveryWindow(now = new Date(), startHour = 21, endHour = 9) {
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const istDate = new Date(now.getTime() + istOffsetMs);
    const istHour = istDate.getUTCHours();
    const s = Number(startHour);
    const e = Number(endHour);
    if (s === e) return true;
    if (s > e) {
        return istHour >= s || istHour < e;
    }
    return istHour >= s && istHour < e;
}

function normalizeShopDeliverySettings(shop) {
    const raw = (shop && shop.homeDeliverySettings) || {};
    return {
        useCustomPricing: Boolean(raw.useCustomPricing),
        baseCharge: Math.max(0, Number(raw.baseCharge ?? 20)),
        baseKm: Math.max(1, Number(raw.baseKm ?? 2)),
        extraPerKmCharge: Math.max(0, Number(raw.extraPerKmCharge ?? 10)),
        minOrderAmount: Math.max(0, Number(raw.minOrderAmount ?? 0)),
        freeDeliveryAbove: Math.max(0, Number(raw.freeDeliveryAbove ?? 0)),
        rainModeEnabled: Boolean(raw.rainModeEnabled),
        rainFee: Math.max(0, Number(raw.rainFee ?? 15)),
        lateNightFeeEnabled: Boolean(raw.lateNightFeeEnabled),
        lateNightFee: Math.max(0, Number(raw.lateNightFee ?? 20)),
        lateNightStartHour: Number.isFinite(Number(raw.lateNightStartHour)) ? Number(raw.lateNightStartHour) : 21,
        lateNightEndHour: Number.isFinite(Number(raw.lateNightEndHour)) ? Number(raw.lateNightEndHour) : 9,
        deliveryNote: String(raw.deliveryNote || '').trim(),
        serviceAreaRadius: Math.max(1, Number((shop && shop.serviceAreaRadius) ?? 10))
    };
}

/**
 * Evaluates delivery minimum order, night delivery eligibility, custom shop rules & free-delivery rules.
 */
function evaluateDeliveryPolicy({ shop, dbItems = [], cartItems = [], subtotalAmount = 0, now = new Date() } = {}) {
    const isFoodShop = isFoodShopCategory(shop?.category);
    const isFoodOrder =
        isFoodShop ||
        dbItems.some(isFoodOrderItem) ||
        cartItems.some(isFoodOrderItem);
    const shopSettings = normalizeShopDeliverySettings(shop);
    const nightStart = shopSettings.useCustomPricing ? shopSettings.lateNightStartHour : 21;
    const nightEnd = shopSettings.useCustomPricing ? shopSettings.lateNightEndHour : 9;
    const isNightHours = isNightDeliveryWindow(now, nightStart, nightEnd);
    const hasQuickOrIceCreamItem =
        dbItems.some(isQuickOrPerishableItem) ||
        cartItems.some(isQuickOrPerishableItem);

    const shopAllowsFreeDelivery = !shop || shop.allowFreeDelivery !== false;
    const isCustomShop = shopSettings.useCustomPricing;

    // When a shop owner manages their own delivery settings:
    // - They decide their own minimum order amount (0 = any bill allowed)
    // - They decide whether and above what amount delivery is free (PASR 1st-order free promo does not override shop charges)
    const allowPasrFirstOrderFree = !isCustomShop && shopAllowsFreeDelivery && !isFoodShop && !hasQuickOrIceCreamItem;
    const allowFreeDelivery = isCustomShop
        ? shopSettings.freeDeliveryAbove > 0
        : (shopAllowsFreeDelivery && !isFoodShop && !hasQuickOrIceCreamItem);

    const minOrderAmount = isCustomShop
        ? shopSettings.minOrderAmount
        : (isFoodShop ? FOOD_MIN_HOME_DELIVERY_AMOUNT : 0);
    const numericSubtotal = Number(subtotalAmount) || 0;
    const meetsMinimumOrder = numericSubtotal >= minOrderAmount;
    const minOrderShortfall = meetsMinimumOrder ? 0 : Math.ceil(minOrderAmount - numericSubtotal);
    const minOrderErrorMessage = !meetsMinimumOrder
        ? `Minimum order for home delivery at ${shop?.shopName || 'this shop'} is ₹${minOrderAmount}. Please add ₹${minOrderShortfall} more to proceed.`
        : null;

    return {
        isFoodShop,
        isFoodOrder,
        isNightHours,
        allowNightDelivery: isFoodOrder || (isCustomShop && shopSettings.lateNightFeeEnabled),
        hasQuickOrIceCreamItem,
        allowFreeDelivery,
        allowPasrFirstOrderFree,
        minOrderAmount,
        meetsMinimumOrder,
        minOrderShortfall,
        minOrderErrorMessage,
        shopSettings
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
    const shopSettings = options && options.shopSettings ? options.shopSettings : null;
    const usingCustomPricing = Boolean(shopSettings && shopSettings.useCustomPricing);

    // Treat 0 distance (same location or very close) as 0.1 km minimum
    if (distanceKm === 0) distanceKm = 0.1;

    // 2. Auto-round distance up (e.g. 1.2 -> 2 km, minimum 1 km)
    const roundedDistance = Math.max(1, Math.ceil(distanceKm));

    let ratePerKm;
    let distanceCharge;
    let nightCharge = 0;
    let rainCharge = 0;

    if (usingCustomPricing) {
        const baseKm = Math.max(1, Number(shopSettings.baseKm || 2));
        const baseCharge = Math.max(0, Number(shopSettings.baseCharge || 0));
        const extraPerKm = Math.max(0, Number(shopSettings.extraPerKmCharge || 0));
        const extraKm = Math.max(0, roundedDistance - baseKm);

        ratePerKm = extraPerKm > 0 ? extraPerKm : 0;
        distanceCharge = baseCharge + extraKm * extraPerKm;
        rainCharge = shopSettings.rainModeEnabled ? Math.max(0, Number(shopSettings.rainFee || 0)) : 0;
        nightCharge = (shopSettings.lateNightFeeEnabled && isNightHours)
            ? Math.max(0, Number(shopSettings.lateNightFee || 0))
            : 0;
    } else {
        // 3. Default PASR Per-km rate: ₹5/km default; for food orders strictly > 2 km, ₹10/km
        ratePerKm = (isFoodOrder && distanceKm > FOOD_BASE_RANGE_KM)
            ? FOOD_OVER_2KM_RATE_PER_KM
            : RATE_PER_KM;
        distanceCharge = roundedDistance * ratePerKm;

        // 4. Default Night surcharge (+₹10 strictly for food orders during 9 PM - 9 AM IST)
        nightCharge = (isFoodOrder && isNightHours) ? NIGHT_FOOD_SURCHARGE : 0;
    }

    const standardCharge = distanceCharge + nightCharge + rainCharge;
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

    // Dynamic Free delivery threshold (Only eligible for non-food <= 5 km, or shop's custom threshold if set)
    let freeDeliveryThreshold = (!isFoodOrder && roundedDistance <= 5)
        ? Math.max(150, 150 + (roundedDistance - 1) * 50)
        : null;
    if (usingCustomPricing) {
        freeDeliveryThreshold = shopSettings.freeDeliveryAbove > 0 ? Number(shopSettings.freeDeliveryAbove) : null;
    }

    return {
        distance: roundedDistance,        // The rounded distance used for calculation
        rawDistance: Number(distanceKm.toFixed(2)), // Original precise distance
        ratePerKm,
        distanceCharge,
        rainCharge,
        nightCharge,
        usingCustomPricing,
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
    normalizeShopDeliverySettings,
    evaluateDeliveryPolicy,
    calculateDeliveryPricing
};
