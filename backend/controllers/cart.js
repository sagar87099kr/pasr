const Item = require("../data/item");
const Shop = require("../data/shops");
const distanceUtil = require("../utils/distance");
const chargeUtil = require("../utils/deliveryCharge");
const FreeDeliveryUsage = require("../data/freeDeliveryUsage");
const { isSizeEnabledCategory } = require("../utils/sizeHelpers");

// Initialize cart if it doesn't exist
const initCart = (req) => {
    if (!req.session.cart) {
        req.session.cart = {
            shopId: null,
            items: [],
            subtotal: 0
        };
    }
};

// Calculate cart subtotal
const calculateSubtotal = (cart) => {
    cart.subtotal = cart.items.reduce((total, item) => total + (item.price * item.quantity), 0);
};

// Add item to cart
module.exports.addToCart = async (req, res, next) => {
    try {
        initCart(req);

        const { itemId, quantity, itemImage, shopName, selectedSize } = req.body;
        const parsedQuantity = parseInt(quantity || 1, 10);
        const cleanSelectedSize = String(selectedSize || "").trim();

        if (parsedQuantity <= 0) {
            return res.status(400).json({ success: false, message: "Quantity must be greater than zero." });
        }

        let item = await Item.findById(itemId).populate({
            path: 'shop',
            populate: [
                { path: 'owner' },
                { path: 'bazaar' }
            ]
        });

        let isProduct = false;
        if (!item) {
            // Check if it's a Local Bazar Product
            const Product = require("../data/product");
            item = await Product.findById(itemId).populate('owner').populate('bazaar');
            if (item) isProduct = true;
        }

        if (!item) {
            return res.status(404).json({ success: false, message: "Item not found." });
        }

        let shopId, finalShopName, shopUpiId, shopOwnerUsername, bazaarName, shopLocation, shopCategory;

        if (isProduct) {
            shopId = item.owner._id.toString();
            finalShopName = `Local Bazar: ${item.owner.name}`;
            shopUpiId = item.upiId || null;
            shopOwnerUsername = item.owner.username;
            bazaarName = item.bazaar ? item.bazaar.bazaarName : null;
            shopLocation = null; // Products might not have a strict location field on owner
            shopCategory = '';
        } else {
            if (!item.shop) {
                return res.status(404).json({ success: false, message: "Shop associated with this item not found." });
            }
            shopId = item.shop._id.toString();
            finalShopName = shopName || item.shop.shopName || 'Local Shop';
            shopUpiId = item.shop.upiId || null;
            shopOwnerUsername = item.shop.owner ? item.shop.owner.username : null;
            bazaarName = item.shop.bazaar ? item.shop.bazaar.bazaarName : null;
            shopLocation = item.shop.location || null;
            shopCategory = item.shop.category || '';
        }

        const cart = req.session.cart;

        // MULTI-SHOP CART: We no longer restrict to one shop.
        // But we MUST check if the shop is currently open/active.
        if (!isProduct && item.shop) {
            const shop = item.shop;
            const now = new Date();
            const istOffsetMs = 5.5 * 60 * 60 * 1000;
            const nowIST = new Date(now.getTime() + istOffsetMs);
            const istH = nowIST.getUTCHours();
            const istM = nowIST.getUTCMinutes();
            const nowStr = (istH < 10 ? '0' : '') + istH + ':' + (istM < 10 ? '0' : '') + istM;

            const isOwner = req.user && shop.owner && shop.owner.equals(req.user._id);

            if (!isOwner) {
                if (!shop.isActive || shop.isHoliday) {
                    return res.status(400).json({ success: false, message: "This shop is currently closed and not accepting orders." });
                }
                if (shop.openingTime && shop.closingTime) {
                    if (!(nowStr >= shop.openingTime && nowStr <= shop.closingTime)) {
                        return res.status(400).json({ success: false, message: `This shop is currently closed. It will open at ${shop.openingTime}.` });
                    }
                }
            }
        }

        const existingItemIndex = cart.items.findIndex(
            i => String(i.itemId) === String(itemId) && String(i.selectedSize || "") === cleanSelectedSize
        );
        const existingQty = existingItemIndex > -1 ? cart.items[existingItemIndex].quantity : 0;
        const totalRequestedQty = existingQty + parsedQuantity;

        // Per-size stock & category checks for regular shop items
        if (!isProduct) {
            const hasTrackedSizes = Array.isArray(item.sizeStock) && item.sizeStock.length > 0;
            const isSizedShop = item.shop && isSizeEnabledCategory(item.shop.category);
            const hasLegacySizes = isSizedShop && Array.isArray(item.sizes) && item.sizes.length > 0;

            if (hasTrackedSizes) {
                if (!cleanSelectedSize) {
                    return res.status(400).json({ success: false, message: "Please select a size before adding to cart." });
                }
                const sizeEntry = item.sizeStock.find(s => s.size === cleanSelectedSize);
                if (!sizeEntry) {
                    return res.status(400).json({ success: false, message: `Size "${cleanSelectedSize}" is not available for this product.` });
                }
                if (sizeEntry.stock < totalRequestedQty) {
                    return res.status(400).json({
                        success: false,
                        message: sizeEntry.stock <= 0
                            ? `Size "${cleanSelectedSize}" is currently out of stock.`
                            : `Only ${sizeEntry.stock} unit(s) available in size "${cleanSelectedSize}".`
                    });
                }
            } else if (hasLegacySizes) {
                if (!cleanSelectedSize) {
                    return res.status(400).json({ success: false, message: "Please select a size before adding to cart." });
                }
                if (!item.sizes.includes(cleanSelectedSize)) {
                    return res.status(400).json({ success: false, message: `Size "${cleanSelectedSize}" is not available for this product.` });
                }
                if (item.quantity < totalRequestedQty) {
                    return res.status(400).json({
                        success: false,
                        message: item.quantity <= 0 ? "This product is currently out of stock." : `Only ${item.quantity} unit(s) available in stock.`
                    });
                }
            } else if (item.quantity < totalRequestedQty) {
                return res.status(400).json({
                    success: false,
                    message: item.quantity <= 0 ? "This product is currently out of stock." : `Only ${item.quantity} unit(s) available in stock.`
                });
            }
        }

        // Calculate actual price after discount
        let originalPrice = item.price;
        let actualPrice = item.price;
        if (!isProduct && item.discount > 0) {
            actualPrice = Math.round(item.price * (1 - item.discount / 100));
        }

        const category = isProduct ? item.categories : item.itemCategory;
        const restrictedCategories = ['Mobile', 'Laptop', 'Tablet', 'Television', 'High Value Electronics', 'Electronics'];
        if (restrictedCategories.includes(category) && actualPrice > 5000) {
            return res.status(400).json({ success: false, message: "Delivery is not allowed for high value electronics over ₹5000. Please visit the shop to purchase this product." });
        }

        const incomingDeliveryType = item.deliveryType || 'standard';

        if (cart.items.length > 0) {
            const existingDeliveryType = cart.items[0].deliveryType;
            if (existingDeliveryType !== incomingDeliveryType) {
                return res.status(400).json({ 
                    success: false, 
                    message: `You cannot mix ${existingDeliveryType} delivery items with ${incomingDeliveryType} delivery items. Please place separate orders.` 
                });
            }
        }

        if (existingItemIndex > -1) {
            cart.items[existingItemIndex].quantity += parsedQuantity;
            // Update price to latest in case it changed or has discount
            cart.items[existingItemIndex].price = actualPrice;
            cart.items[existingItemIndex].originalPrice = originalPrice;
        } else {
            const { isFoodShopCategory, isFoodOrderItem } = require("../utils/deliveryPricing");
            const itemIsFood = isFoodShopCategory(shopCategory) || isFoodOrderItem({ itemCategory: category, shopCategory });
            cart.items.push({
                itemId: item._id,
                name: isProduct ? item.productName : item.name,
                price: actualPrice,
                originalPrice: originalPrice,
                quantity: parsedQuantity,
                selectedSize: cleanSelectedSize,
                image: itemImage || (isProduct ? (item.productImage[0] ? item.productImage[0].url : '') : (item.img && item.img.url ? item.img.url : '')),
                shopId: shopId,
                shopName: finalShopName,
                shopCategory: shopCategory,
                itemCategory: category || '',
                isFoodOrder: itemIsFood,
                shopUpiId: shopUpiId,
                shopOwnerUsername: shopOwnerUsername,
                bazaarName: bazaarName,
                shopLocation: shopLocation,
                deliveryType: incomingDeliveryType,
                canDeliverByBike: item.canDeliverByBike !== false,
                preparationTime: item.preparationTime || 0,
                maxDeliveryDistance: item.maxDeliveryDistance || 10
            });
        }

        calculateSubtotal(cart);
        req.flash("success", "Item added to cart");
        console.log("[CART] Adding item. Current session ID:", req.sessionID);
        console.log("[CART] Cart to save:", JSON.stringify(cart, null, 2));
        req.session.save((err) => {
            if (err) console.error("[CART] Save error:", err);
            else console.log("[CART] Save callback success!");
            res.status(200).json({ success: true, message: "Item added to cart", cart });
        });
    } catch (e) {
        next(e);
    }
};

// View Cart
module.exports.viewCart = async (req, res) => {
    console.log("[CART] Viewing cart. Current session ID:", req.sessionID);
    console.log("[CART] Before initCart:", req.session.cart ? JSON.stringify(req.session.cart.items.length) + " items" : "No cart");
    initCart(req);
    console.log("[CART] After initCart:", JSON.stringify(req.session.cart, null, 2));

    const { isFoodShopCategory, isFoodOrderItem } = require("../utils/deliveryPricing");
    const mongoose = require("mongoose");
    const foodShopIdSet = new Set();
    const homeDeliveryDisabledShopIdSet = new Set();

    try {
        const items = req.session.cart?.items || [];
        const uniqueShopIds = [...new Set(items.map(i => i.shopId).filter(id => id && mongoose.Types.ObjectId.isValid(String(id))))];
        if (uniqueShopIds.length > 0) {
            const shops = await Shop.find({ _id: { $in: uniqueShopIds } }).select('category homeDeliveryAvailable homeDeliverySettings').lean();
            const catByShop = {};
            const deliveryByShop = {};
            const nightAllowedByShop = {};
            shops.forEach(s => {
                catByShop[String(s._id)] = s.category || '';
                deliveryByShop[String(s._id)] = s.homeDeliveryAvailable !== false;
                nightAllowedByShop[String(s._id)] = Boolean(
                    s.homeDeliverySettings &&
                    s.homeDeliverySettings.useCustomPricing &&
                    s.homeDeliverySettings.lateNightFeeEnabled
                );
            });
            items.forEach(item => {
                const sid = String(item.shopId);
                const sCat = item.shopCategory || catByShop[sid] || '';
                if (!item.shopCategory && sCat) item.shopCategory = sCat;
                const itemIsFood = Boolean(item.isFoodOrder) || isFoodShopCategory(sCat) || isFoodOrderItem(item);
                item.isFoodOrder = itemIsFood;
                const shopHomeDelivery = deliveryByShop[sid] !== false;
                item.homeDeliveryAvailable = shopHomeDelivery;
                item.allowNightDelivery = itemIsFood || Boolean(nightAllowedByShop[sid]);
                if (!shopHomeDelivery && item.shopId) {
                    homeDeliveryDisabledShopIdSet.add(sid);
                }
                if ((itemIsFood || nightAllowedByShop[sid]) && item.shopId) {
                    foodShopIdSet.add(sid);
                }
            });
        }
    } catch (err) {
        console.warn("[CART] Could not enrich food metadata:", err.message);
    }

    const foodShopIds = [...foodShopIdSet];
    const homeDeliveryDisabledShopIds = [...homeDeliveryDisabledShopIdSet];

    if (req.xhr || (req.headers.accept && req.headers.accept.includes('application/json'))) {
        const coins = req.user && req.user.coins ? req.user.coins : 0;
        const isPrepaidOnly = req.user ? req.user.isPrepaidOnly : false;
        return res.json({ success: true, cart: req.session.cart, foodShopIds, homeDeliveryDisabledShopIds, coins: coins, isPrepaidOnly: isPrepaidOnly });
    }
    
    // Render an EJS page
    res.render("pages/cart", { cart: req.session.cart, foodShopIds, homeDeliveryDisabledShopIds, currUser: req.user || null });
};

// Remove item from cart
module.exports.removeFromCart = (req, res) => {
    initCart(req);
    const { itemId } = req.params;
    const rawSize = req.query.selectedSize !== undefined ? req.query.selectedSize : req.body?.selectedSize;
    const hasSizeFilter = rawSize !== undefined;
    const cleanSize = String(rawSize || "").trim();

    const cart = req.session.cart;
    if (hasSizeFilter) {
        cart.items = cart.items.filter(
            i => !(String(i.itemId) === String(itemId) && String(i.selectedSize || "") === cleanSize)
        );
    } else {
        cart.items = cart.items.filter(i => String(i.itemId) !== String(itemId));
    }

    // Clear shopId if cart is completely empty
    if (cart.items.length === 0) {
        cart.shopId = null;
    }

    calculateSubtotal(cart);
    req.flash("success", "Item removed from cart");
    req.session.save(() => {
        res.status(200).json({ success: true, message: "Item removed", cart });
    });
};

// Update item quantity in cart
module.exports.updateQuantity = async (req, res) => {
    initCart(req);
    const { itemId } = req.params;
    const { action } = req.body; // 'increase' or 'decrease'
    const rawSize = req.body?.selectedSize !== undefined ? req.body.selectedSize : req.query?.selectedSize;
    const hasSizeFilter = rawSize !== undefined;
    const cleanSize = String(rawSize || "").trim();

    const cart = req.session.cart;
    const itemIndex = cart.items.findIndex(i =>
        String(i.itemId) === String(itemId) &&
        (!hasSizeFilter || String(i.selectedSize || "") === cleanSize)
    );

    if (itemIndex > -1) {
        const targetItem = cart.items[itemIndex];
        if (action === 'increase') {
            const dbItem = await Item.findById(itemId).select("quantity sizeStock").lean();
            if (dbItem) {
                const nextQty = targetItem.quantity + 1;
                if (Array.isArray(dbItem.sizeStock) && dbItem.sizeStock.length > 0 && targetItem.selectedSize) {
                    const sizeEntry = dbItem.sizeStock.find(s => s.size === targetItem.selectedSize);
                    const available = sizeEntry ? sizeEntry.stock : 0;
                    if (nextQty > available) {
                        return res.status(400).json({
                            success: false,
                            message: available <= 0
                                ? `Size "${targetItem.selectedSize}" is out of stock.`
                                : `Only ${available} unit(s) available in size "${targetItem.selectedSize}".`
                        });
                    }
                } else if (nextQty > dbItem.quantity) {
                    return res.status(400).json({
                        success: false,
                        message: `Only ${dbItem.quantity} unit(s) available in stock.`
                    });
                }
            }
            targetItem.quantity += 1;
        } else if (action === 'decrease') {
            targetItem.quantity -= 1;
            if (targetItem.quantity <= 0) {
                cart.items.splice(itemIndex, 1);
            }
        }

        // Clear shopId if cart is completely empty
        if (cart.items.length === 0) {
            cart.shopId = null;
        }

        calculateSubtotal(cart);
        req.session.save(() => {
            res.status(200).json({ success: true, message: "Quantity updated", cart });
        });
    } else {
        res.status(404).json({ success: false, message: "Item not found in cart" });
    }
};

// Clear entire cart
module.exports.clearCart = (req, res) => {
    req.session.cart = {
        shopId: null,
        items: [],
        subtotal: 0
    };
    req.flash("success", "All items removed from cart");
    req.session.save(() => {
        res.status(200).json({ success: true, message: "Cart cleared" });
    });
};

// Calculate delivery fee dynamically for the cart preview
module.exports.calculateDeliveryFee = async (req, res, next) => {
    try {
        const cart = req.session.cart;
        if (!cart || cart.items.length === 0) {
            return res.status(400).json({ success: false, message: "Cart is empty." });
        }

        const { lat, lng, shopId } = req.body;
        if (!lat || !lng) {
            return res.status(400).json({ success: false, message: "Location coordinates required." });
        }

        if (!shopId) {
            return res.status(400).json({ success: false, message: "Shop ID required." });
        }

        let shop = await Shop.findById(shopId).populate('bazaar');
        if (shop && shop.homeDeliveryAvailable === false) {
            return res.status(400).json({
                success: false,
                code: "SHOP_HOME_DELIVERY_DISABLED",
                homeDeliveryAvailable: false,
                message: "Home delivery is currently not available for this shop. Please select Self Pickup."
            });
        }
        let sLoc;

        if (shop && shop.bazaar && shop.bazaar.geometry && shop.bazaar.geometry.coordinates) {
            sLoc = shop.bazaar.geometry.coordinates; // Use Bazaar's coordinates as the delivery hub
        } else if (shop && shop.geometry && shop.geometry.coordinates) {
            sLoc = shop.geometry.coordinates; // Fallback to Shop's coordinates [lng, lat]
        } else {
            // Check if it's a Local Bazar Seller (stored as shopId which is owner._id)
            const Product = require("../data/product");
            const product = await Product.findOne({ owner: shopId });
            if (product && product.geometry && product.geometry.coordinates) {
                sLoc = product.geometry.coordinates;
            }
        }

        if (!sLoc) {
            return res.status(404).json({ success: false, message: "Shop location not found." });
        }

        // Subtotal & items for THIS shop
        const shopItems = cart.items.filter(i => String(i.shopId) === String(shopId));
        const shopSubtotal = shopItems.reduce((acc, i) => acc + (i.price * i.quantity), 0);

        const dbItems = await Item.find({ _id: { $in: shopItems.map(i => i.itemId) } })
            .select('name itemCategory deliveryCategory deliveryType')
            .lean();

        const { calculateDeliveryPricing, evaluateDeliveryPolicy } = require("../utils/deliveryPricing");
        const policy = evaluateDeliveryPolicy({
            shop,
            dbItems,
            cartItems: shopItems,
            subtotalAmount: shopSubtotal
        });

        // Food delivery minimum ₹100 rule (only for food categories, not other categories)
        if (!policy.meetsMinimumOrder) {
            return res.status(400).json({
                success: false,
                code: "MIN_FOOD_ORDER_REQUIRED",
                minOrderAmount: policy.minOrderAmount,
                subtotal: shopSubtotal,
                message: policy.minOrderErrorMessage
            });
        }

        // distanceUtil expects (lat1, lon1, lat2, lon2, useGoogle)
        const distanceInKm = await distanceUtil.calculateDistance(
            parseFloat(lat), parseFloat(lng),
            sLoc[1], sLoc[0],
            true
        );

        if (policy.shopSettings && policy.shopSettings.useCustomPricing && shop && shop.serviceAreaRadius > 0 && distanceInKm > shop.serviceAreaRadius) {
            return res.status(400).json({
                success: false,
                code: "SHOP_DELIVERY_RADIUS_EXCEEDED",
                maxRadiusKm: shop.serviceAreaRadius,
                message: `Sorry, ${shop.shopName || 'this shop'} delivers within ${shop.serviceAreaRadius} km only (${distanceInKm.toFixed(1)} km away). Please select Self Pickup.`
            });
        }

        // Time check (IST: 9 AM to 9 PM default; food or shops with Late Night Fee enabled deliver at night too)
        if (!policy.allowNightDelivery && policy.isNightHours && req.user && String(req.user.username) !== '7979082525') {
            return res.status(400).json({ 
                success: false, 
                message: `Home Delivery is available from 9 AM to 9 PM. For orders outside these hours, please contact the shop owner directly.` 
            });
        }

        const canDeliverByBike = cart.items.every(i => i.canDeliverByBike !== false);
        if (!canDeliverByBike) {
            return res.status(400).json({
                success: false,
                message: "Some items in your cart cannot be delivered by bike. Pickup from Shop Only."
            });
        }

        const pricing = calculateDeliveryPricing(distanceInKm, null, {
            isFoodOrder: policy.isFoodOrder,
            isNightHours: policy.isNightHours,
            shopSettings: policy.shopSettings
        });
        
        let deliveryCharge = pricing.customerCharge;
        let customerChargeOptions = pricing.customerChargeOptions;

        let isFirstOrder = false;
        if (req.user && req.user.username) {
            const existing = await FreeDeliveryUsage.findOne({ mobile: String(req.user.username) });
            if (!existing) isFirstOrder = true;
        }

        // Offers:
        // - PASR 1st order free delivery only applies when allowPasrFirstOrderFree is true and distance <= 5 km
        // - Shop's own freeDeliveryAbove threshold applies across their delivery radius when set
        const isCustomShop = Boolean(policy.shopSettings && policy.shopSettings.useCustomPricing);
        const shopAllowsFreeDelivery = policy.allowFreeDelivery;
        const allowPasrFirstOrder = Boolean(policy.allowPasrFirstOrderFree) && distanceInKm <= 5.0;
        const isEligibleForOffers = allowPasrFirstOrder || (isCustomShop && shopAllowsFreeDelivery) || (distanceInKm <= 5.0 && shopAllowsFreeDelivery);
        const effectiveIsFirstOrder = allowPasrFirstOrder && isFirstOrder;

        let effectiveDeliveryCharge = deliveryCharge;
        const freeDeliveryThreshold = shopAllowsFreeDelivery ? pricing.freeDeliveryThreshold : null;
        
        if (effectiveIsFirstOrder || (shopAllowsFreeDelivery && isEligibleForOffers && freeDeliveryThreshold && shopSubtotal >= freeDeliveryThreshold)) {
            effectiveDeliveryCharge = 0;
            customerChargeOptions = [0]; // Free delivery
        }
        let platformFee = effectiveIsFirstOrder ? 0 : 5;

        res.status(200).json({
            success: true,
            distance: distanceInKm.toFixed(1),
            deliveryCharge,
            effectiveDeliveryCharge,
            ratePerKm: pricing.ratePerKm,
            distanceCharge: pricing.distanceCharge,
            rainCharge: pricing.rainCharge || 0,
            nightCharge: pricing.nightCharge || 0,
            usingCustomPricing: pricing.usingCustomPricing || false,
            deliveryNote: policy.shopSettings ? policy.shopSettings.deliveryNote : "",
            isFoodOrder: policy.isFoodOrder,
            isNightHours: policy.isNightHours,
            platformFee,
            customerChargeOptions,
            isFirstOrder: effectiveIsFirstOrder,
            subtotal: shopSubtotal,
            freeDeliveryThreshold,
            isEligibleForOffers,
            total: shopSubtotal + effectiveDeliveryCharge + platformFee
        });
    } catch (e) {
        next(e);
    }
};

module.exports.getCartRecommendations = async (req, res, next) => {
    try {
        const { shopIds } = req.query;
        const Item = require("../data/item");

        // Get current cart item IDs to exclude them from recommendations
        const currentCartItemIds = [];
        if (req.session.cart && req.session.cart.items) {
            req.session.cart.items.forEach(item => {
                if (item.itemId) currentCartItemIds.push(item.itemId.toString());
            });
        }

        let shopIdArray = [];
        if (shopIds) {
            shopIdArray = shopIds.split(",").map(id => id.trim()).filter(Boolean);
        }

        let query = {
            isActive: true,
            quantity: { $gt: 0 },
            _id: { $nin: currentCartItemIds }
        };

        if (shopIdArray.length > 0) {
            query.$or = [
                { shop: { $in: shopIdArray } },
                { isAddon: true }
            ];
        }

        const recommendations = await Item.find(query)
            .populate('product')
            .populate('shop', 'shopName location')
            .limit(30)
            .lean();

        // Sort: isAddon: true first, then lowest price first (₹5 - ₹30 items prioritized)
        recommendations.sort((a, b) => {
            const isAddonA = a.isAddon ? 1 : 0;
            const isAddonB = b.isAddon ? 1 : 0;
            if (isAddonA !== isAddonB) return isAddonB - isAddonA;
            return (a.price || 0) - (b.price || 0);
        });

        const selected = recommendations.slice(0, 12).map(item => {
            const product = item.product || {};
            const itemName = product.name || item.name || 'Essential Item';
            const itemImg = (item.img && item.img.url) ? item.img.url : (product.img && product.img.url ? product.img.url : '');
            const discount = item.discount || 0;
            const price = item.price || 0;
            const finalPrice = discount > 0 ? Math.round(price * (1 - discount / 100)) : price;
            const unit = item.sizes && item.sizes.length > 0 ? item.sizes[0] : '';
            const shopName = item.shop ? item.shop.shopName : 'Store';
            const shopId = item.shop ? (item.shop._id ? item.shop._id.toString() : item.shop.toString()) : '';

            return {
                _id: item._id,
                itemId: item._id,
                name: itemName,
                imgUrl: itemImg,
                image: itemImg,
                price: finalPrice,
                originalPrice: price,
                discount: discount,
                unit: unit,
                isAddon: !!item.isAddon,
                shopId: shopId,
                shopName: shopName
            };
        });

        res.status(200).json({ success: true, items: selected });
    } catch (error) {
        console.error("Error fetching cart recommendations:", error);
        res.status(500).json({ success: false, message: "Server error" });
    }
};

