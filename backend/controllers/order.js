const Order = require("../data/order");
const Shop = require("../data/shops");
const distanceUtil = require("../utils/distance");
const chargeUtil = require("../utils/deliveryCharge");
const { calculateDeliveryPricing, evaluateDeliveryPolicy } = require("../utils/deliveryPricing");
const otpUtil = require("../utils/otpGenerator");
const { createNotification } = require("../utils/notificationHelper");
const FreeDeliveryUsage = require("../data/freeDeliveryUsage");
const { reverseGeocode } = require("../utils/geocoder");
const orderBus = require("../events/eventBus");


// Helper to generate a unique string (e.g., PASR-ORDER-12345)
const generateOrderId = () => `PASR-ORD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

// Helper to get seller details (ID and location) for an order
const getOrderSellerDetails = async (order) => {
    const Shop = require("../data/shops");
    // Try finding a Shop
    let shop = await Shop.findById(order.shopId).populate("owner");
    if (shop && shop.geometry && shop.geometry.coordinates) {
        return {
            sellerId: shop.owner ? shop.owner._id : null,
            location: shop.geometry.coordinates,
            name: shop.shopName,
            phone: shop.owner ? shop.owner.username : null,
            isShop: true
        };
    } else {
        // Check if it's a Local Bazar Seller (direct user)
        const Product = require("../data/product");
        const product = await Product.findOne({ owner: order.shopId });
        if (product && product.geometry && product.geometry.coordinates) {
            const Customer = require("../data/customers");
            const seller = await Customer.findById(order.shopId);
            return {
                sellerId: order.shopId,
                location: product.geometry.coordinates,
                name: seller ? `Local Bazar: ${seller.name}` : "Local Seller",
                phone: seller ? seller.username : null,
                isShop: false
            };
        }
    }
    return null;
};

// 1. Checkout & Create Order
module.exports.checkoutOrder = async (req, res, next) => {
    try {
        const cart = req.session.cart;
        if (!cart || cart.items.length === 0) {
            return res.status(400).json({ success: false, message: "Cart is empty." });
        }

        // 1. Extract inputs
        const { paymentType, lat, lng, shopId, orderId: clientOrderId, deliveryType, useCoins, selectedDeliveryCharge } = req.body;
        const customerId = req.user._id;

        if (!shopId) {
            return res.status(400).json({ success: false, message: "Shop ID is required for checkout." });
        }

        if (!deliveryType || !['HOME_DELIVERY', 'SELF_PICKUP'].includes(deliveryType)) {
            return res.status(400).json({ success: false, message: "Please specify delivery type: HOME_DELIVERY or SELF_PICKUP." });
        }

        // Allow PREPAID for SELF_PICKUP so penalized users (who are forced to use PREPAID) can checkout.

        // Cancellation Penalty Check
        const Customer = require("../data/customers");
        const customer = await Customer.findById(req.user._id);
        if (customer && customer.pendingPenalty > 0) {
            return res.status(403).json({ 
                success: false, 
                hasPenalty: true, 
                message: "You have a pending cancellation penalty. Please pay it to continue shopping.",
                penaltyAmount: customer.pendingPenalty
            });
        }

        // Force Prepaid Check
        if (customer && customer.isPrepaidOnly && paymentType === 'COD') {
            return res.status(403).json({
                success: false,
                isPrepaidOnly: true,
                message: "Due to past delivery issues, your account is restricted to Prepaid orders only."
            });
        }

        if (paymentType === 'COD') {
            if (customer && customer.mandatoryOnlineOrdersCount > 0 && String(customer.username) !== '7979082525') {
                return res.status(403).json({ success: false, message: "COD disabled due to consecutive cancellations. Please use online payment." });
            }
        }

        // 1.5 Order Safety: Prevent duplicate orders
        if (clientOrderId) {
            const existingOrder = await Order.findOne({ orderId: clientOrderId });
            if (existingOrder) {
                return res.status(400).json({ success: false, message: "Order processed successfully (duplicate blocked)." });
            }
        }

        // Filter items for this specific shop
        const shopItems = cart.items.filter(item => item.shopId === shopId);
        if (shopItems.length === 0) {
            return res.status(400).json({ success: false, message: "No items found for this shop in your cart." });
        }

        // Fetch Shop and validate operating status, hours, & home delivery toggle
        let shop = await Shop.findById(shopId).populate('bazaar');
        if (shop) {
            if (deliveryType === 'HOME_DELIVERY' && shop.homeDeliveryAvailable === false) {
                return res.status(400).json({
                    success: false,
                    code: "SHOP_HOME_DELIVERY_DISABLED",
                    message: "Home delivery is currently not available for this shop. Please select Self Pickup."
                });
            }
            const isOwner = req.user && shop.owner && shop.owner.equals(req.user._id);
            if (!isOwner) {
                if (!shop.isActive || shop.isHoliday) {
                    return res.status(400).json({ success: false, message: "This shop is currently closed and not accepting orders." });
                }
                if (shop.openingTime && shop.closingTime) {
                    const now = new Date();
                    const istOffsetMs = 5.5 * 60 * 60 * 1000;
                    const nowIST = new Date(now.getTime() + istOffsetMs);
                    const istH = nowIST.getUTCHours();
                    const istM = nowIST.getUTCMinutes();
                    const nowStr = (istH < 10 ? '0' : '') + istH + ':' + (istM < 10 ? '0' : '') + istM;

                    if (!(nowStr >= shop.openingTime && nowStr <= shop.closingTime)) {
                        return res.status(400).json({ 
                            success: false, 
                            message: `This shop is currently closed. It will open at ${shop.openingTime}.` 
                        });
                    }
                }
            }
        }

        // Pre-fetch item metadata & enforce food delivery minimum ₹100 BEFORE decrementing inventory
        const Item = require("../data/item");
        const subtotalAmount = shopItems.reduce((acc, item) => acc + (item.price * item.quantity), 0);
        const dbItems = await Item.find({ _id: { $in: shopItems.map(i => i.itemId) } })
            .select("name itemCategory deliveryCategory deliveryType")
            .lean();

        const deliveryPolicy = evaluateDeliveryPolicy({
            shop,
            dbItems,
            cartItems: shopItems,
            subtotalAmount
        });

        if (deliveryType === 'HOME_DELIVERY' && !deliveryPolicy.meetsMinimumOrder) {
            return res.status(400).json({
                success: false,
                code: "MIN_FOOD_ORDER_REQUIRED",
                minOrderAmount: deliveryPolicy.minOrderAmount,
                subtotal: subtotalAmount,
                message: deliveryPolicy.minOrderErrorMessage
            });
        }

        // 2. ATOMIC INVENTORY CHECK & UPDATE
        const { decrementItemInventory, revertInventoryUpdates } = require("../utils/sizeHelpers");
        const inventoryUpdates = [];

        for (let item of shopItems) {
            const decRes = await decrementItemInventory({
                itemId: item.itemId,
                qty: item.quantity,
                selectedSize: item.selectedSize || '',
                name: item.name
            });

            if (!decRes.ok) {
                // Out of stock. Rollback any previously updated items in this order loop.
                await revertInventoryUpdates(inventoryUpdates);
                return res.status(400).json({
                    success: false,
                    message: decRes.message
                });
            }
            inventoryUpdates.push({
                id: item.itemId,
                qty: item.quantity,
                selectedSize: item.selectedSize || '',
                name: item.name
            });
        }

        // 3. Calculate amounts based on delivery type
        let deliveryCharge = 0;
        let distanceInKm = 0;

        let deliveryDistance = 0;
        let pasrCommission = 0;
        let partnerEarning = 0;
        let estimatedFuelCost = 0;
        let partnerProfit = 0;

        let firstOrderDiscount = 0;
        let grantFreeDelivery = false;
        let deliveryAddress = '';
        let isFirstOrder = false;

        if (req.user && req.user.username) {
            const existing = await FreeDeliveryUsage.findOne({ mobile: String(req.user.username) });
            if (!existing) isFirstOrder = true;
        }

        if (deliveryType === 'SELF_PICKUP') {
            // Self-pickup: no delivery charge, no distance calculation needed
            deliveryCharge = 0;
            distanceInKm = 0;
        } else {
            // HOME_DELIVERY: time, bazaar, location and distance logic
            
            // 1. Time Restriction (9 AM to 9 PM IST default; food or Late Night Fee shops allowed at night)
            const isVIPUser = Boolean(req.user && String(req.user.username) === '7979082525');
            
            if (!deliveryPolicy.allowNightDelivery && !isVIPUser && deliveryPolicy.isNightHours) {
                await revertInventoryUpdates(inventoryUpdates);
                return res.status(400).json({ success: false, message: "Sorry we can deliver products only between 9 AM and 9 PM." });
            }

            // 2. Removed Hardcoded Bazaar Restriction (Handled by Distance Radius now)


            let cLoc = null;
            const parsedLat = parseFloat(lat);
            const parsedLng = parseFloat(lng);
            console.log(`[Checkout HOME_DELIVERY] lat=${lat} lng=${lng} → parsedLat=${parsedLat} parsedLng=${parsedLng}`);

            if (isFinite(parsedLat) && isFinite(parsedLng)) {
                cLoc = [parsedLng, parsedLat]; // [lng, lat]
            } else if (req.user.geometry && req.user.geometry.coordinates) {
                cLoc = req.user.geometry.coordinates;
                console.log(`[Checkout HOME_DELIVERY] Using user profile geometry: ${JSON.stringify(cLoc)}`);
            }

            if (!cLoc || cLoc.length !== 2 || !isFinite(cLoc[0]) || !isFinite(cLoc[1])) {
                await revertInventoryUpdates(inventoryUpdates);
                return res.status(400).json({ success: false, message: "Please select a valid delivery address to continue." });
            }

            // Shop location
            let sLoc;


            if (shop && shop.bazaar && shop.bazaar.geometry && shop.bazaar.geometry.coordinates) {
                sLoc = shop.bazaar.geometry.coordinates; // Use Bazaar's coordinates as the delivery hub
            } else if (shop && shop.geometry && shop.geometry.coordinates) {
                sLoc = shop.geometry.coordinates; // Fallback to Shop's coordinates [lng, lat]
            } else {
                // Check if it's a Local Bazar Seller
                const Product = require("../data/product");
                const product = await Product.findOne({ owner: shopId });
                if (product && product.geometry && product.geometry.coordinates) {
                    sLoc = product.geometry.coordinates;
                }
            }

            if (!sLoc) {
                await revertInventoryUpdates(inventoryUpdates);
                return res.status(404).json({ success: false, message: "Shop or Seller location is unavailable." });
            }

            // Calculate distance
            distanceInKm = await distanceUtil.calculateDistance(
                cLoc[1], cLoc[0],
                sLoc[1], sLoc[0],
                true
            );
            console.log(`[Checkout HOME_DELIVERY] distanceInKm=${distanceInKm}`);

            // Guard against NaN distance (can happen if Google Maps API fails and coords are borderline)
            if (!isFinite(distanceInKm) || isNaN(distanceInKm)) {
                await revertInventoryUpdates(inventoryUpdates);
                return res.status(400).json({ success: false, message: "Could not calculate delivery distance. Please try again." });
            }

            // Treat 0 distance as minimum 0.1 km (shop and customer at same coordinates)
            if (distanceInKm === 0) distanceInKm = 0.1;

            if (deliveryPolicy.shopSettings && deliveryPolicy.shopSettings.useCustomPricing && shop && shop.serviceAreaRadius > 0 && distanceInKm > shop.serviceAreaRadius) {
                await revertInventoryUpdates(inventoryUpdates);
                return res.status(400).json({
                    success: false,
                    code: "SHOP_DELIVERY_RADIUS_EXCEEDED",
                    message: `Sorry, ${shop.shopName || 'this shop'} delivers within ${shop.serviceAreaRadius} km only (${distanceInKm.toFixed(1)} km away). Please select Self Pickup.`
                });
            }

            let freeDeliveryThreshold = 150; // Fallback
            // Calculate Delivery Pricing metrics
            try {
                const pricing = calculateDeliveryPricing(distanceInKm, selectedDeliveryCharge || null, {
                    isFoodOrder: deliveryPolicy.isFoodOrder,
                    isNightHours: deliveryPolicy.isNightHours,
                    shopSettings: deliveryPolicy.shopSettings
                });
                deliveryCharge = pricing.customerCharge;
                deliveryDistance = pricing.distance;
                pasrCommission = pricing.pasrCommission;
                partnerEarning = pricing.partnerEarning;
                estimatedFuelCost = pricing.estimatedFuelCost;
                partnerProfit = pricing.partnerProfit;
                freeDeliveryThreshold = pricing.freeDeliveryThreshold || 150;

                // Save this preference to the user's address if possible (background task)
                if (selectedDeliveryCharge && req.user) {
                    const Customer = require("../data/customers");
                    Customer.updateOne(
                        { _id: req.user._id, "savedAddresses.addressStr": deliveryAddress },
                        { $set: { "savedAddresses.$.preferredDeliveryCharge": pricing.customerCharge } }
                    ).exec().catch(console.error); // Fire and forget
                }

            } catch (pricingError) {
                await revertInventoryUpdates(inventoryUpdates);
                return res.status(400).json({ success: false, message: pricingError.message });
            }

            // Reverse-geocode to get human-readable delivery address
            try {
                const geoRes = await reverseGeocode(cLoc); // cLoc is [lng, lat]
                if (geoRes.body.features.length > 0) {
                    deliveryAddress = geoRes.body.features[0].place_name;
                }
            } catch (_) {
                // Address lookup is non-critical — continue without it
                deliveryAddress = `Near ${cLoc[1].toFixed(4)}, ${cLoc[0].toFixed(4)}`;
            }

            // Free Delivery Logic:
            // - PASR 1st-order promo applies only when allowPasrFirstOrderFree is true and within 5 km
            // - Shop's own freeDeliveryAbove threshold applies across their configured radius
            const isCustomShop = Boolean(deliveryPolicy.shopSettings && deliveryPolicy.shopSettings.useCustomPricing);
            const shopAllowsFreeDelivery = deliveryPolicy.allowFreeDelivery;
            const allowPasrFirstOrder = Boolean(deliveryPolicy.allowPasrFirstOrderFree) && distanceInKm <= 5.0;
            const isEligibleForOffers = allowPasrFirstOrder || (isCustomShop && shopAllowsFreeDelivery) || (distanceInKm <= 5.0 && shopAllowsFreeDelivery);
            const effectiveIsFirstOrder = allowPasrFirstOrder && isFirstOrder;

            let effectiveDeliveryCharge = deliveryCharge;
            if (effectiveIsFirstOrder || (shopAllowsFreeDelivery && isEligibleForOffers && freeDeliveryThreshold && subtotalAmount >= freeDeliveryThreshold)) {
                effectiveDeliveryCharge = 0;
                grantFreeDelivery = effectiveIsFirstOrder; // Only track usage if they claimed the first order promo
            } else {
                grantFreeDelivery = false;
            }

            firstOrderDiscount = deliveryCharge - effectiveDeliveryCharge; // the actual discount given
            deliveryCharge = effectiveDeliveryCharge;
        }

        let platformFee = 0;
        if (deliveryType === 'HOME_DELIVERY') {
            const allowPasrFirstOrder = Boolean(deliveryPolicy.allowPasrFirstOrderFree) && distanceInKm <= 5.0;
            const effectiveIsFirstOrder = allowPasrFirstOrder && isFirstOrder;
            platformFee = effectiveIsFirstOrder ? 0 : 5;
        }

        let shopCommission = 0;
        if (deliveryType === 'HOME_DELIVERY' && shop) {
            shopCommission = (subtotalAmount * (shop.commissionPercentage || 0)) / 100;
        }

        let totalAmount = subtotalAmount + deliveryCharge + platformFee;

        // Apply Coin Discount (Capped at 50% of subtotal order value, max ₹50)
        let coinDiscount = 0;
        if (useCoins === true || useCoins === 'true') {
            const Customer = require("../data/customers");
            const customerDoc = await Customer.findById(customerId);
            if (customerDoc && customerDoc.coins > 0) {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const todaysOrders = await Order.find({
                    customerId: customerId,
                    createdAt: { $gte: today }
                });
                const coinsUsedToday = todaysOrders.reduce((sum, ord) => sum + (ord.coinDiscount || 0), 0);
                
                const remainingDailyLimit = Math.max(0, 50 - coinsUsedToday);
                const fiftyPercent = Math.floor(subtotalAmount * 0.50);
                const maxAllowedCoins = Math.min(remainingDailyLimit, fiftyPercent);
                coinDiscount = Math.min(customerDoc.coins, maxAllowedCoins, totalAmount);
                totalAmount -= coinDiscount;
                
                customerDoc.coins -= coinDiscount;
                await customerDoc.save();
            }
        }

        // Apply 2% Razorpay Payment Gateway Fee for PREPAID online orders
        let paymentGatewayFee = 0;
        if (paymentType === 'PREPAID' && totalAmount > 0) {
            paymentGatewayFee = Math.round(totalAmount * 0.02 * 100) / 100;
            totalAmount = Math.round((totalAmount + paymentGatewayFee) * 100) / 100;
        }

        // Calculate ETA
        let estimatedDeliveryTime = null;
        if (deliveryType === 'HOME_DELIVERY' && shopItems.length > 0) {
            const itemDeliveryType = shopItems[0].deliveryType || 'standard';
            const now = new Date();
            if (itemDeliveryType === 'instant') {
                now.setMinutes(now.getMinutes() + 25); // Max 25 mins
                estimatedDeliveryTime = now;
            } else if (itemDeliveryType === 'grocery') {
                now.setHours(now.getHours() + 2); // Max 2 hours
                estimatedDeliveryTime = now;
            } else {
                now.setHours(now.getHours() + 24); // Max 24 hours
                estimatedDeliveryTime = now;
            }
        }

        // Determine Delivery Priority based on items' deliveryCategory
        let deliveryPriority = 'GREEN';
        for (let it of dbItems) {
            if (it.deliveryCategory === 'quick') deliveryPriority = 'RED';
            else if (it.deliveryCategory === 'fast' && deliveryPriority !== 'RED') deliveryPriority = 'YELLOW';
        }

        // Create Order Document
        const order = new Order({
            orderId: clientOrderId || generateOrderId(),
            customerId,
            shopId: shopId,
            items: shopItems,
            subtotalAmount,
            deliveryCharge,
            platformFee,
            paymentGatewayFee,
            totalAmount,
            distanceInKm,
            deliveryType,
            deliveryPriority,
            deliveryAddress,
            firstOrderDiscount,
            coinDiscount,

            deliveryDistance,
            pasrCommission,
            shopCommission,
            partnerEarning,
            estimatedFuelCost,
            partnerProfit,

            estimatedDeliveryTime,

            paymentType,
            paymentStatus: 'PENDING',
            deliveryOTP: otpUtil.generateOTP(),
            orderStatus: (paymentType === 'PREPAID' && totalAmount > 0) ? 'PENDING_PAYMENT' : 'ORDER_SHARED',
            adminVerified: deliveryType === 'SELF_PICKUP'
        });

        await order.save();

        // Record free delivery usage AFTER order is saved (so failed orders don't consume the free delivery)
        if (grantFreeDelivery) {
            await FreeDeliveryUsage.create({ mobile: String(req.user.username), usedAt: new Date() });
        }

        // Only emit event immediately for COD or zero-amount prepaid (fully paid by coins)
        if (paymentType === 'COD' || (paymentType === 'PREPAID' && totalAmount === 0)) {
            orderBus.emit("ORDER_CREATED", order);
        }

        // Only clear items immediately for COD. 
        // For PREPAID, items are cleared in /api/payment/verify-payment upon successful payment.
        if (paymentType === 'COD') {
            cart.items = cart.items.filter(i => String(i.shopId) !== String(shopId));
            if (cart.items.length === 0) {
                cart.totalItems = 0;
                cart.subtotal = 0;
            }
            req.session.save();
        }

        let razorpayOrderData = null;
        if (paymentType === 'PREPAID') {
            if (totalAmount === 0) {
                // If coins cover the entire amount, mark as VERIFIED directly
                order.paymentStatus = 'VERIFIED';
                order.orderStatus = 'ORDER_SHARED';
                await order.save();
                orderBus.emit("PAYMENT_VERIFIED", order);
            } else {
                const Razorpay = require('razorpay');
                const rzp = new Razorpay({
                    key_id: process.env.RAZORPAY_KEY_ID,
                    key_secret: process.env.RAZORPAY_KEY_SECRET
                });
                const rzpOrder = await rzp.orders.create({
                    amount: Math.round(totalAmount * 100), // amount in paise
                    currency: 'INR',
                    receipt: order.orderId
                });
                order.razorpayOrderId = rzpOrder.id;
                await order.save(); // Save the newly attached razorpay ID

                razorpayOrderData = {
                    id: rzpOrder.id,
                    amount: rzpOrder.amount,
                    currency: rzpOrder.currency,
                    keyId: process.env.RAZORPAY_KEY_ID
                };
            }
        }
        cart.subtotal = cart.items.reduce((total, item) => total + (item.price * item.quantity), 0);

        const sellerDetails = await getOrderSellerDetails(order);
        const itemsSummary = shopItems.map(i => i.name).join(", ");

        res.status(201).json({
            success: true,
            message: "Order created successfully",
            orderId: order.orderId,
            orderDbId: order._id,
            shopOwnerPhone: sellerDetails ? sellerDetails.phone : null,
            itemsSummary,
            totalAmount: order.totalAmount,
            paymentType: order.paymentType,
            deliveryType: order.deliveryType,
            razorpay: razorpayOrderData
        });

    } catch (e) {
        next(e);
    }
};

// 2. Shop Accepts Order
module.exports.shopAcceptOrder = async (req, res, next) => {
    try {
        const { id } = req.params; // Order _id

        // Find order
        const order = await Order.findById(id);
        if (!order) {
            return res.status(404).json({ success: false, message: "Order not found." });
        }

        const sellerDetails = await getOrderSellerDetails(order);
        if (!sellerDetails || !sellerDetails.sellerId.equals(req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized: You do not own this shop/listing." });
        }

        if (order.orderStatus !== 'CREATED') {
            return res.status(400).json({ success: false, message: "Order cannot be accepted at this stage." });
        }

        order.orderStatus = 'ACCEPTED';
        await order.save();

        // Emit Event (handled by notificationService)
        orderBus.emit("ORDER_ACCEPTED", order);

        res.status(200).json({ success: true, message: "Order accepted by shop.", order });
    } catch (e) {
        next(e);
    }
};

// 3. Shop Confirms Payment (For PREPAID)
module.exports.shopConfirmPayment = async (req, res, next) => {
    try {
        const { id } = req.params;
        const order = await Order.findById(id);
        if (!order) return res.status(404).json({ success: false, message: "Order not found" });

        const sellerDetails = await getOrderSellerDetails(order);
        if (!sellerDetails || !sellerDetails.sellerId.equals(req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized." });
        }

        if (order.paymentType !== 'PREPAID') {
            return res.status(400).json({ success: false, message: "This order is not PREPAID." });
        }

        order.paymentStatus = 'VERIFIED';
        order.orderStatus = 'READY_FOR_DELIVERY'; // Automatically moves to ready once payment verified for prepaid
        await order.save();

        // Emit Event
        orderBus.emit("ORDER_READY", order);

        res.status(200).json({ success: true, message: "Payment verified. Order ready for delivery.", order });
    } catch (e) {
        next(e);
    }
}

// 4. Shop Marks COD Order Ready
module.exports.shopMarkReady = async (req, res, next) => {
    try {
        const { id } = req.params;
        const order = await Order.findById(id);
        if (!order) return res.status(404).json({ success: false, message: "Order not found" });

        const sellerDetails = await getOrderSellerDetails(order);
        if (!sellerDetails || !sellerDetails.sellerId.equals(req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized." });
        }

        if (order.paymentType === 'PREPAID' && order.paymentStatus !== 'VERIFIED') {
            return res.status(400).json({ success: false, message: "Cannot mark ready before verifying PREPAID payment." });
        }

        order.orderStatus = 'READY_FOR_DELIVERY';
        await order.save();

        // Emit Event (handled by notificationService)
        orderBus.emit("ORDER_READY", order);



        res.status(200).json({ success: true, message: "Order marked ready for delivery.", order });
    } catch (e) {
        next(e);
    }
}

// 4b. Shop Marks Order as Packed (from WhatsApp Link)
module.exports.shopPackOrder = async (req, res, next) => {
    try {
        const { id } = req.params;
        const order = await Order.findById(id);
        if (!order) return res.status(404).json({ success: false, message: "Order not found" });

        const sellerDetails = await getOrderSellerDetails(order);
        if (!sellerDetails || !sellerDetails.sellerId.equals(req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized." });
        }

        order.orderStatus = 'PACKED';
        await order.save();

        const { createNotification } = require("../utils/notificationHelper");
        if (typeof createNotification === 'function') {
            await createNotification(
                order.customerId,
                'ORDER_STATUS_UPDATE',
                order._id,
                'Order Packed',
                `Your order ${order.orderId} is packed by the shop.`
            );
        }

        // Emit Event
        orderBus.emit("ORDER_PACKED", order);
        orderBus.emit("DELIVERY_BROADCAST", order);

        res.status(200).json({ success: true, message: "Order marked as packed.", order });
    } catch (e) {
        next(e);
    }
}

// 5. Customer Gets their Orders & Shop Orders
module.exports.getCustomerOrders = async (req, res, next) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const skip = (page - 1) * limit;

        // Auto-reconcile any pending prepaid orders in background so /my-orders responds instantly
        if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
            setImmediate(async () => {
                try {
                    const pendingPrepaid = await Order.find({
                        customerId: req.user._id,
                        paymentType: 'PREPAID',
                        orderStatus: 'PENDING_PAYMENT',
                        razorpayOrderId: { $exists: true, $ne: null }
                    });

                    if (pendingPrepaid.length > 0) {
                        const Razorpay = require('razorpay');
                        const { confirmAndShareOrder } = require('./payment');
                        const rzp = new Razorpay({
                            key_id: process.env.RAZORPAY_KEY_ID,
                            key_secret: process.env.RAZORPAY_KEY_SECRET
                        });

                        for (const pendingOrd of pendingPrepaid) {
                            try {
                                const payments = await rzp.orders.fetchPayments(pendingOrd.razorpayOrderId);
                                const captured = payments.items?.find(p => p.status === 'captured' || p.captured === true);
                                if (captured) {
                                    console.log(`[myOrders] Auto-reconciled captured order ${pendingOrd.orderId}`);
                                    await confirmAndShareOrder(pendingOrd, captured.id, null, req);
                                }
                            } catch (fetchErr) {
                                console.error(`[myOrders] Reconcile error for ${pendingOrd.orderId}:`, fetchErr.message);
                            }
                        }
                    }
                } catch (recErr) {
                    console.error("[myOrders] Reconcile background error:", recErr);
                }
            });
        }

        const orders = await Order.find({
            customerId: req.user._id,
            // Exclude orders that are PREPAID and still PENDING
            $nor: [{ paymentType: 'PREPAID', paymentStatus: 'PENDING' }]
        })
            .populate({
                path: 'items.itemId',
                populate: { path: 'product', select: 'img' },
                select: 'img product'
            })
            .populate('deliveryPartnerId', 'fullName phoneNumber profilePhoto rating ratingCount totalDeliveries')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit + 1);

        const hasMore = orders.length > limit;
        if (hasMore) orders.pop();

        // Resolve seller details for each order to handle both Shops and Local Bazar
        const processedOrders = await Promise.all(orders.map(async (order) => {
            const orderObj = order.toObject();
            const sellerDetails = await getOrderSellerDetails(order);
            if (sellerDetails) {
                orderObj.resolvedSeller = sellerDetails;
            }

            // Resolve item images
            if (orderObj.items) {
                orderObj.items = orderObj.items.map(item => {
                    let imageUrl = '';
                    if (item.itemId) {
                        if (item.itemId.img && item.itemId.img.url) {
                            imageUrl = item.itemId.img.url;
                        } else if (item.itemId.product && item.itemId.product.img && item.itemId.product.img.url) {
                            imageUrl = item.itemId.product.img.url;
                        }
                    }
                    item.imageUrl = imageUrl;
                    return item;
                });
            }

            return orderObj;
        }));

        // Return JSON for API
        if (req.xhr || (req.headers.accept && req.headers.accept.includes('application/json'))) {
            return res.json({ success: true, orders: processedOrders, hasMore });
        }

        // Render the page
        res.render("pages/myOrders.ejs", { orders: processedOrders });
    } catch (e) {
        next(e);
    }
}

// 5b. Shopkeeper Dashboard — only orders for their shops
module.exports.getShopOrders = async (req, res, next) => {
    try {
        const Customer = require("../data/customers");

        // Find all shops owned by this user
        const ownedShops = await Shop.find({ owner: req.user._id }).select('_id shopName dueToPasr');
        const shopIds = ownedShops.map(s => s._id.toString());
        const totalDue = ownedShops.reduce((sum, s) => sum + (s.dueToPasr || 0), 0);

        if (shopIds.length === 0 && String(req.user._id) === String(req.user._id)) {
            // Also check Local Bazar (where shopId === seller's customerId)
        }

        // Fetch orders for all owned shops (including Local Bazar where shopId = owner _id)
        const allShopIds = [...shopIds.map(id => require('mongoose').Types.ObjectId.createFromHexString(id)), req.user._id];

        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const skip = (page - 1) * limit;

        const orders = await Order.find({
            shopId: { $in: allShopIds },
            adminVerified: true,
            $nor: [{ paymentType: 'PREPAID', paymentStatus: 'PENDING' }]
        })
            .populate({
                path: 'items.itemId',
                populate: { path: 'product', select: 'img' },
                select: 'img product'
            })
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit + 1);

        const hasMore = orders.length > limit;
        if (hasMore) orders.pop();

        // Resolve customer & shop details
        const processedOrders = await Promise.all(orders.map(async (order) => {
            const orderObj = order.toObject();

            // Resolve seller (shop) info
            const sellerDetails = await getOrderSellerDetails(order);
            if (sellerDetails) orderObj.resolvedSeller = sellerDetails;

            // Resolve customer info
            try {
                const customer = await Customer.findById(order.customerId).select('name username');
                if (customer) {
                    orderObj.resolvedCustomer = { name: customer.name, mobile: customer.username };
                }
            } catch (_) { }

            // Resolve item images
            if (orderObj.items) {
                orderObj.items = orderObj.items.map(item => {
                    let imageUrl = '';
                    if (item.itemId) {
                        if (item.itemId.img && item.itemId.img.url) {
                            imageUrl = item.itemId.img.url;
                        } else if (item.itemId.product && item.itemId.product.img && item.itemId.product.img.url) {
                            imageUrl = item.itemId.product.img.url;
                        }
                    }
                    item.imageUrl = imageUrl;
                    return item;
                });
            }

            return orderObj;
        }));

        const pendingCount = await Order.countDocuments({
            shopId: { $in: allShopIds },
            adminVerified: true,
            orderStatus: { $in: ['CREATED', 'ACCEPTED', 'READY_FOR_DELIVERY'] },
            $nor: [{ paymentType: 'PREPAID', paymentStatus: 'PENDING' }]
        });

        res.render("pages/shopOrders.ejs", {
            orders: processedOrders,
            ownedShops,
            pendingCount,
            totalDue
        });
    } catch (e) {
        next(e);
    }
}



// 6a. Shopkeeper: Deliver by themselves (self delivery)
module.exports.selfDeliver = async (req, res, next) => {
    try {
        const { id } = req.params;
        const order = await Order.findById(id);
        if (!order) return res.status(404).json({ success: false, message: "Order not found." });

        const sellerDetails = await getOrderSellerDetails(order);
        if (!sellerDetails || !sellerDetails.sellerId.equals(req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized." });
        }

        if (!['READY_FOR_DELIVERY', 'ACCEPTED', 'CREATED'].includes(order.orderStatus)) {
            return res.status(400).json({ success: false, message: "Order cannot be self-delivered at this stage." });
        }

        order.selfDelivery = true;
        order.orderStatus = 'OUT_FOR_DELIVERY';
        await order.save();

        // Emit Event
        orderBus.emit("ORDER_OUT_FOR_DELIVERY", order);



        res.status(200).json({ success: true, message: "Order marked as self-delivery. You're on the way!" });
    } catch (e) {
        next(e);
    }
};

// 6b. Shopkeeper: Broadcast to all delivery partners
module.exports.broadcastDelivery = async (req, res, next) => {
    try {
        const { id } = req.params;
        const order = await Order.findById(id);
        if (!order) return res.status(404).json({ success: false, message: "Order not found." });

        const sellerDetails = await getOrderSellerDetails(order);
        if (!sellerDetails || !sellerDetails.sellerId.equals(req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized." });
        }

        if (!['READY_FOR_DELIVERY', 'ACCEPTED', 'CREATED'].includes(order.orderStatus)) {
            return res.status(400).json({ success: false, message: "Order is not in a deliverable state." });
        }

        const shopLat = sellerDetails.location[1];
        const shopLng = sellerDetails.location[0];

        // Find all eligible delivery partners in range
        const DeliveryPartner = require("../data/deliveryPartner");
        const allPartners = await DeliveryPartner.find({
            isActive: true,
            isApproved: true,
            isBlocked: false,
            $expr: { $lt: ["$currentOrders", "$maxOrdersLimit"] }
        });

        const partnersInRange = allPartners.filter(p => {
            const dist = distanceUtil.calculateDistance(shopLat, shopLng, p.workLocation.lat, p.workLocation.lng);
            return dist <= p.workLocation.serviceRadius;
        });

        if (partnersInRange.length === 0) {
            return res.status(404).json({ success: false, message: "No delivery partners are currently available in your area." });
        }

        // Mark order as BROADCAST
        order.orderStatus = 'BROADCAST';
        await order.save();

        // Emit Event for Partners
        orderBus.emit("ORDER_BROADCAST", { order, partners: partnersInRange });



        res.status(200).json({
            success: true,
            message: `Broadcast sent to ${partnersInRange.length} partner(s) nearby. Waiting for someone to accept.`,
            broadcastCount: partnersInRange.length
        });
    } catch (e) {
        next(e);
    }
};

// 6c. Delivery partner claims a broadcast order (first come, first served)
module.exports.claimBroadcastOrder = async (req, res, next) => {
    try {
        const { id } = req.params;
        const DeliveryPartner = require("../data/deliveryPartner");

        const partner = await DeliveryPartner.findOne({ user: req.user._id });
        if (!partner) return res.status(403).json({ success: false, message: "Delivery partner profile not found." });
        if (!partner.isApproved || partner.isBlocked) return res.status(403).json({ success: false, message: "Your account is not authorized." });

        // Atomically claim the order (only if still BROADCAST — prevents two partners grabbing same order)
        const order = await Order.findOneAndUpdate(
            { _id: id, orderStatus: 'BROADCAST' },
            {
                orderStatus: 'ASSIGNED',
                deliveryPartnerId: partner._id,
                partnerSnapshot: {
                    name: partner.fullName,
                    phone: partner.phoneNumber,
                    vehicle: partner.vehicleType
                }
            },
            { new: true }
        );

        if (!order) {
            return res.status(409).json({ success: false, message: "This order was already claimed by another partner. Check for other available orders." });
        }

        // Increment partner load
        await DeliveryPartner.findByIdAndUpdate(partner._id, { $inc: { currentOrders: 1 } });

        // Emit Event
        orderBus.emit("ORDER_STATUS_UPDATE", { order, event: "ASSIGNED" });


        // Emit Event for Seller (Partner claimed)
        orderBus.emit("ORDER_CLAIMED", { order, partner });



        res.status(200).json({
            success: true,
            message: "Order claimed! Go to the shop and pick it up.",
            order: { orderId: order.orderId, totalAmount: order.totalAmount }
        });
    } catch (e) {
        next(e);
    }
};

// 6e. Complete Order with OTP Verification & Earnings/Commission Split
module.exports.completeOrder = async (req, res, next) => {
    try {
        const { id } = req.params;
        const otp = req.body.otp || req.body.deliveryOTP;
        const Order = require("../data/order");
        const Shop = require("../data/shops");
        const DeliveryPartner = require("../data/deliveryPartner");

        const order = await Order.findById(id);
        if (!order) return res.status(404).json({ success: false, message: "Order not found." });

        // Basic authorization: Only the assigned delivery partner OR the shop owner (if self-delivery) can complete
        let isAuthorized = false;
        if (order.deliveryPartnerId) {
            const partner = await DeliveryPartner.findById(order.deliveryPartnerId);
            if (partner && partner.user.equals(req.user._id)) {
                isAuthorized = true;
            }
        }

        const sellerDetails = await getOrderSellerDetails(order);
        if (sellerDetails && sellerDetails.sellerId.equals(req.user._id)) {
            isAuthorized = true;
        }

        if (!isAuthorized) {
            return res.status(403).json({ success: false, message: "Unauthorized to complete this order." });
        }

        if (order.deliveryOTP !== otp) {
            return res.status(400).json({ success: false, message: "Invalid Delivery OTP." });
        }

        if (order.orderStatus === 'COMPLETED') {
            return res.status(400).json({ success: false, message: "Order already completed." });
        }

        // --- Financial Logic ---
        const deliveryCharge = order.deliveryCharge || 0;
        const shop = await Shop.findById(order.shopId);

        if (order.deliveryPartnerId) {
            // Case 1: Delivery Partner delivered
            // Shop owes PASR 100% of delivery charge
            if (shop) {
                shop.dueToPasr = (shop.dueToPasr || 0) + Number(deliveryCharge.toFixed(2));
                await shop.save();
            }

            // Partner earns the dynamically calculated partnerEarning
            const partner = await DeliveryPartner.findById(order.deliveryPartnerId);
            if (partner) {
                // Backward compatibility fallback to (deliveryCharge - 5) if old order is processed
                let earnings = order.partnerEarning || Math.max(0, Number((deliveryCharge - 5).toFixed(2)));
                partner.totalEarnings = (partner.totalEarnings || 0) + earnings;
                partner.pendingPayout = (partner.pendingPayout || 0) + earnings;
                partner.currentOrders = Math.max(0, (partner.currentOrders || 1) - 1);
                partner.totalDeliveries = (partner.totalDeliveries || 0) + 1;
                await partner.save();
            }
        } else if (order.selfDelivery) {
            // Case 2: Shop Owner delivered (Self Delivery)
            // Shop owes PASR the dynamically calculated commission
            if (shop) {
                // Backward compatibility fallback to 5 rupees if old order is processed
                let commission = order.pasrCommission || 5;
                shop.dueToPasr = (shop.dueToPasr || 0) + commission;
                await shop.save();
            }
        }

        // Update Order
        order.orderStatus = 'COMPLETED';
        order.deliveredAt = new Date();
        order.paymentStatus = 'COLLECTED';
        await order.save();

        // Cancellation Penalty Reset Logic
        const Customer = require("../data/customers");
        const compCustomer = await Customer.findById(order.customerId);
        if (compCustomer) {
            compCustomer.consecutiveCancellations = 0;
            if (compCustomer.mandatoryOnlineOrdersCount > 0) {
                compCustomer.mandatoryOnlineOrdersCount -= 1;
            }
            await compCustomer.save();

            // Handle Deferred Referral Reward
            if (compCustomer.referredBy && !compCustomer.referralRewardClaimed) {
                const updatedCustomer = await Customer.findOneAndUpdate(
                    { _id: compCustomer._id, referralRewardClaimed: { $ne: true } },
                    { $set: { referralRewardClaimed: true } }
                );
                if (updatedCustomer) {
                    await Customer.updateOne(
                        { _id: compCustomer.referredBy },
                        { $inc: { coins: 10, referralCount: 1 } }
                    );
                }
            }
        }

        // Emit Event
        orderBus.emit("ORDER_COMPLETED", order);

        res.status(200).json({
            success: true,
            message: "Order completed successfully! Earnings/Commissions updated.",
            order
        });
    } catch (e) {
        next(e);
    }
};

// 7. Manual Payout Management

// 7a. Admin resets shop's due amount after manual payment
module.exports.resetShopDue = async (req, res, next) => {
    try {
        const { shopId } = req.params;
        const Shop = require("../data/shops");
        const shop = await Shop.findById(shopId);
        if (!shop) return res.status(404).json({ success: false, message: "Shop not found." });

        shop.dueToPasr = 0;
        await shop.save();

        res.status(200).json({ success: true, message: "Shop due amount reset successfully." });
    } catch (e) {
        next(e);
    }
};

// 7b. Admin resets partner's pending payout after manual payment
module.exports.resetPartnerPayout = async (req, res, next) => {
    try {
        const { partnerId } = req.params;
        const DeliveryPartner = require("../data/deliveryPartner");
        const partner = await DeliveryPartner.findById(partnerId);
        if (!partner) return res.status(404).json({ success: false, message: "Partner not found." });

        partner.pendingPayout = 0;
        await partner.save();

        res.status(200).json({ success: true, message: "Partner pending payout reset successfully." });
    } catch (e) {
        next(e);
    }
};

// 6d. Legacy: keep old requestDelivery as alias for broadcastDelivery for backward compatibility
module.exports.requestDelivery = module.exports.broadcastDelivery;

// Cancel Order (Handles Razorpay Refunds & Inventory Restock)
module.exports.cancelOrder = async (req, res, next) => {
    try {
        const { id } = req.params;
        const order = await Order.findById(id);

        if (!order) {
            return res.status(404).json({ success: false, message: "Order not found." });
        }

        const Shop = require("../data/shops");
        const shop = await Shop.findById(order.shopId);

        // Authorize: Only the Customer who placed it OR the Shop owner can cancel it
        const isCustomer = order.customerId.equals(req.user._id);
        let isShopOwner = false;
        if (shop && shop.owner && shop.owner.equals(req.user._id)) {
            isShopOwner = true;
        } else if (String(order.shopId) === String(req.user._id)) {
            isShopOwner = true;
        }
        
        if (!isCustomer && !isShopOwner) {
            return res.status(403).json({ success: false, message: "Unauthorized to cancel this order." });
        }

        // State Check
        const nonCancellableStates = ['PACKED', 'READY_FOR_DELIVERY', 'ASSIGNED', 'OUT_FOR_DELIVERY', 'COMPLETED', 'CANCELLED'];
        if (nonCancellableStates.includes(order.orderStatus)) {
            return res.status(400).json({ success: false, message: `Cannot cancel order in ${order.orderStatus} state.` });
        }

        // ATOMIC LOCK: Optimistic Concurrency Control
        const lockedOrder = await Order.findOneAndUpdate(
            { _id: order._id, orderStatus: order.orderStatus },
            { $set: { orderStatus: 'CANCELLED', cancellationReason: isCustomer ? "Cancelled by Customer" : "Cancelled by Shop" } },
            { new: true }
        );

        if (!lockedOrder) {
            return res.status(400).json({ success: false, message: "Order state has already been changed or cancelled." });
        }

        // Process Razorpay Refund if Prepaid
        if (lockedOrder.paymentType === 'PREPAID' && lockedOrder.paymentStatus === 'VERIFIED') {
            if (lockedOrder.razorpayPaymentId) {
                const Razorpay = require('razorpay');
                const rzp = new Razorpay({
                    key_id: process.env.RAZORPAY_KEY_ID,
                    key_secret: process.env.RAZORPAY_KEY_SECRET
                });
                
                try {
                    // Razorpay accepts amounts in paise
                    await rzp.payments.refund(lockedOrder.razorpayPaymentId, { 
                        amount: Math.round(lockedOrder.totalAmount * 100) 
                    });
                    lockedOrder.paymentStatus = 'REFUNDED'; // Mark as refunded!
                    await lockedOrder.save();
                } catch (refundError) {
                    console.error("Razorpay Refund Error:", refundError);
                    // Do not return error, the order is already atomically cancelled.
                    // Just log it and continue so the UI updates and they don't retry.
                }
            }
        }

        // Restock Inventory
        const { revertInventoryUpdates: restoreOrderInventory } = require("../utils/sizeHelpers");
        await restoreOrderInventory(lockedOrder.items);

        // Apply Cancellation Penalty
        const Customer = require("../data/customers");
        
        // Removed coin refund logic as per requirements. Coins used for a cancelled order are lost.

        if (isCustomer) {
             const cancelCustomer = await Customer.findById(lockedOrder.customerId).select('username consecutiveCancellations');
             if (cancelCustomer && String(cancelCustomer.username) !== '7979082525') {
                 let updateQuery = { $inc: { consecutiveCancellations: 1 } };
                 if ((cancelCustomer.consecutiveCancellations || 0) + 1 > 3) {
                     updateQuery.$set = { mandatoryOnlineOrdersCount: 3 };
                     updateQuery.$inc.pendingPenalty = 25; // Apply ₹25 penalty
                 }
                 await Customer.updateOne({ _id: lockedOrder.customerId }, updateQuery);
             }
        }

        // Emit Event for Real-Time Push Notification Routing
        orderBus.emit("ORDER_CANCELLED", { order: lockedOrder, cancelledBy: isCustomer ? 'CUSTOMER' : 'SHOP' });

        res.status(200).json({ success: true, message: "Order cancelled successfully.", orderStatus: lockedOrder.orderStatus });

    } catch (e) {
        next(e);
    }
};

// Fetch lightweight statuses for active orders (For polling)
module.exports.getActiveStatuses = async (req, res, next) => {
    try {
        // Find active orders belonging to this user
        const activeOrders = await Order.find({
            customerId: req.user._id,
            orderStatus: { $nin: ['COMPLETED', 'CANCELLED'] }
        }).select('_id orderStatus paymentStatus');

        res.status(200).json({ success: true, activeOrders });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
};

// Render public order request for Shopkeepers clicking WhatsApp Links
module.exports.renderOrderRequest = async (req, res, next) => {
    try {
        const { orderId } = req.params;
        const order = await Order.findOne({ orderId }).populate('items.itemId');
        
        if (!order) {
            req.flash("error", "Order not found");
            return res.redirect("/home");
        }

        const Customer = require("../data/customers");
        const customer = await Customer.findById(order.customerId);

        const sellerDetails = await getOrderSellerDetails(order);
        if (!sellerDetails) {
            req.flash("error", "Shop not found");
            return res.redirect("/home");
        }

        res.render("pages/orderRequest.ejs", { 
            order, 
            customer, 
            shop: sellerDetails 
        });
    } catch (e) {
        next(e);
    }
};

module.exports.rateDeliveryPartner = async (req, res, next) => {
    try {
        const { partnerId } = req.params;
        const { rating } = req.body;
        
        if (!rating || rating < 1 || rating > 5) {
            return res.status(400).json({ success: false, message: "Invalid rating" });
        }

        const DeliveryPartner = require("../data/deliverypartner");
        const partner = await DeliveryPartner.findById(partnerId);
        
        if (!partner) {
            return res.status(404).json({ success: false, message: "Delivery partner not found" });
        }

        const newRatingCount = (partner.ratingCount || 0) + 1;
        const currentTotalRating = (partner.rating || 5) * (partner.ratingCount || 0);
        const newRating = (currentTotalRating + Number(rating)) / newRatingCount;

        partner.rating = parseFloat(newRating.toFixed(1));
        partner.ratingCount = newRatingCount;
        await partner.save();

        res.json({ success: true, message: "Rating submitted successfully" });
    } catch (e) {
        next(e);
    }
};
