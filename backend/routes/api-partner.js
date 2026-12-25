const express = require("express");
const router = express.Router();
const jwt = require("jsonwebtoken");
const Order = require("../data/order");
const Shop = require("../data/shops");
const Product = require("../data/product");
const Item = require("../data/item");
const MasterProduct = require("../data/masterProduct");
const ItemImageRegistry = require("../data/itemImageRegistry");
const { normalizeItemName } = require("../utils/normalization");
const Provider = require("../data/serviceproviders");
const DeliveryPartner = require("../data/deliveryPartner");
const Customer = require("../data/customers");
const ScratchCardCampaign = require("../data/scratchCardCampaign");
const ScratchCard = require("../data/scratchCard");
const ShopCoinBalance = require("../data/shopCoinBalance");
const CoinTransaction = require("../data/coinTransaction");
const ShopStaff = require("../data/shopStaff");
const StaffAttendance = require("../data/staffAttendance");
const { upload, cloudinary } = require("../cloud_con");
const orderBus = require("../events/eventBus");
const { expireOverdueRewards } = require("../utils/rewardExpiry");
const { isSizeEnabledCategory, normalizeSizeInventory, decrementItemInventory, revertInventoryUpdates } = require("../utils/sizeHelpers");

// Subscription & Verification Gate Helpers
function hasActiveSubscription(shop) {
    return Boolean(
        shop &&
        shop.subscription &&
        shop.subscription.status === 'ACTIVE' &&
        shop.subscription.validUntil &&
        new Date(shop.subscription.validUntil) > new Date()
    );
}

function checkShopMarketingAccess(shop) {
    const isVerified = Boolean(shop && (shop.verified || shop.isVerified));
    const isSubscribed = hasActiveSubscription(shop);
    return {
        isVerified,
        isSubscribed,
        canAccess: isVerified && isSubscribed,
        lockReason: !isVerified 
            ? 'VERIFICATION_REQUIRED' 
            : (!isSubscribed ? 'SUBSCRIPTION_REQUIRED' : null)
    };
}

function sendSubscriptionRequired(res, featureLabel) {
    return res.status(403).json({
        success: false,
        code: "SUBSCRIPTION_REQUIRED",
        message: `Active PASR Partner Pro subscription required to use ${featureLabel}.`
    });
}

// Middleware to verify JWT token
const verifyToken = async (req, res, next) => {
    let token = null;
    if (req.headers.authorization && req.headers.authorization.startsWith("Bearer ")) {
        token = req.headers.authorization.split(" ")[1];
    } else if (req.cookies && req.cookies.pasr_token) {
        token = req.cookies.pasr_token;
    }

    if (!token) {
        return res.status(401).json({ success: false, message: "Unauthorized. No token provided." });
    }

    try {
        const decoded = jwt.verify(token, process.env.SECRET || "fallback_secret_for_dev");
        req.user = { _id: decoded.id };
        next();
    } catch (err) {
        // If JWT fails, maybe the client passed the raw user ID as a fallback during development?
        if (token.length === 24) {
             req.user = { _id: token };
             next();
        } else {
             return res.status(401).json({ success: false, message: "Invalid or expired token." });
        }
    }
};

// GET /api/partner/me
router.get("/partner/me", verifyToken, async (req, res) => {
    try {
        const userId = req.user._id;
        const customer = await Customer.findById(userId);
        if (!customer) return res.status(404).json({ success: false, message: "User not found" });
        
        res.json({
            success: true,
            user: {
                name: customer.name || '',
                phone: customer.username ? customer.username.toString() : '',
                address: customer.address || ''
            }
        });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});
// POST /api/partner/register-shop
router.post("/partner/register-shop", verifyToken, async (req, res) => {
    try {
        const { shopName, shopDescription, category, location, openingTime, closingTime, upiId, shopImage } = req.body;
        const shop = new Shop({
            shopName, shopDescription: shopDescription || "", category, location: location || "India",
            openingTime: openingTime || "09:00", closingTime: closingTime || "21:00", upiId: upiId || "",
            owner: req.user._id, verified: false, isFarmer: false,
            geometry: { type: "Point", coordinates: [77.2090, 28.6139] }
        });
        if (shopImage && typeof shopImage === 'string') {
            const { cloudinary } = require('../cloud_con');
            const uploadRes = await cloudinary.uploader.upload(shopImage, {
                folder: 'pasr_DEV',
                transformation: [{ width: 1000, height: 1000, crop: "limit", quality: "auto:good" }],
                format: 'webp'
            });
            shop.shopImage = [{ url: uploadRes.secure_url, filename: uploadRes.public_id }];
        } else {
            shop.shopImage = [];
        }
        await shop.save();
        res.json({ success: true, shopId: shop._id, message: "Shop registered successfully" });
    } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// POST /api/partner/register-provider
router.post("/partner/register-provider", verifyToken, async (req, res) => {
    try {
        const { company, categories, location, experience, discription, price, personImage } = req.body;
        const provider = new Provider({
            company: company || "Freelancer", categories, location: location || "India",
            experience: experience || 1, discription: discription || "", price: price || [0],
            owner: req.user._id, verified: false, geometry: { type: "Point", coordinates: [77.2090, 28.6139] }
        });
        if (personImage && typeof personImage === 'string') {
            const { cloudinary } = require('../cloud_con');
            const uploadRes = await cloudinary.uploader.upload(personImage, {
                folder: 'pasr_DEV',
                transformation: [{ width: 1000, height: 1000, crop: "limit", quality: "auto:good" }],
                format: 'webp'
            });
            provider.personImage = [{ url: uploadRes.secure_url, path: uploadRes.secure_url, filename: uploadRes.public_id }];
        } else {
            provider.personImage = [];
        }
        await provider.save();
        res.json({ success: true, providerId: provider._id, message: "Provider registered successfully" });
    } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// POST /api/partner/register-delivery
router.post("/partner/register-delivery", verifyToken, async (req, res) => {
    try {
        const { fullName, phoneNumber, vehicleType, vehicleNumber, address, dateOfBirth, aadharNumber, panNumber } = req.body;
        const customer = await Customer.findById(req.user._id);
        const dp = new DeliveryPartner({
            user: req.user._id, fullName, phoneNumber: phoneNumber || (customer ? customer.username : 0),
            vehicleType: vehicleType || "bike", vehicleNumber: vehicleNumber || "",
            dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : new Date("1990-01-01"),
            address: { street: address || "India" }, workLocation: { lat: 28.6139, lng: 77.2090 },
            documents: { aadharFront: "mock", aadharBack: "mock", panCard: "mock" },
            aadharNumber: aadharNumber || "0000", panNumber: panNumber || "0000", isActive: false, isApproved: false
        });
        await dp.save();
        res.json({ success: true, deliveryPartnerId: dp._id, message: "Delivery partner registered" });
    } catch (e) {
        if (e.code === 11000) return res.status(400).json({ success: false, message: "Delivery partner profile already exists." });
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/partner/register-farmer
router.post("/partner/register-farmer", verifyToken, async (req, res) => {
    try {
        const { farmName, category, location, phoneNumber, upiId, farmImage, price, quantity } = req.body;
        const product = new Product({
            productName: farmName, categories: category || "Vegetables", location: location || "India",
            upiId: upiId || "", owner: req.user._id, verified: false, 
            price: price ? Number(price) : 0, quantity: quantity ? Number(quantity) : 1,
            geometry: { type: "Point", coordinates: [77.2090, 28.6139] }
        });
        if (farmImage && typeof farmImage === 'string') {
            const { cloudinary } = require('../cloud_con');
            const uploadRes = await cloudinary.uploader.upload(farmImage, {
                folder: 'pasr_DEV',
                transformation: [{ width: 1000, height: 1000, crop: "limit", quality: "auto:good" }],
                format: 'webp'
            });
            product.productImage = [{ url: uploadRes.secure_url, filename: uploadRes.public_id }];
        } else {
            product.productImage = [];
        }
        await product.save();
        res.json({ success: true, farmerId: product._id, message: "Farmer registered successfully as a product" });
    } catch (e) { res.status(500).json({ success: false, message: e.message }); }
});

// GET /api/partner/my-profiles
router.get("/partner/my-profiles", verifyToken, async (req, res) => {
    try {
        const userId = req.user._id;
        const [customer, shops, products, providers] = await Promise.all([
            Customer.findById(userId).select('username').lean(),
            Shop.find({ owner: userId }).select('_id shopName category isFarmer shopImage location').lean(),
            Product.find({ owner: userId }).select('_id productName categories productImage').lean(),
            Provider.find({ owner: userId }).select('_id company name categories').lean()
        ]);
        
        const profiles = [];
        
        // 1. Shops
        shops.forEach(shop => {
            if (shop.isFarmer) return;
            profiles.push({
                _id: shop._id,
                type: 'Shop Owner',
                category: shop.category || 'Retail',
                businessName: shop.shopName,
                location: shop.location || '',
                image: shop.shopImage && shop.shopImage.length > 0 ? shop.shopImage[0].url : ''
            });
        });

        // 1b. Farmers (now saved as Products)
        products.forEach(product => {
            profiles.push({
                _id: product._id,
                type: 'Farmer',
                category: product.categories || 'Agriculture',
                businessName: product.productName,
                image: product.productImage && product.productImage.length > 0 ? product.productImage[0].url : ''
            });
        });

        // 2. Providers
        providers.forEach(provider => {
            profiles.push({
                _id: provider._id,
                type: 'Service Provider',
                category: provider.categories,
                businessName: provider.company || provider.name || 'Service Provider'
            });
        });

        // 3. Delivery Partners
        if (customer && customer.username) {
            const deliveryPartners = await DeliveryPartner.find({ phoneNumber: Number(customer.username) })
                .select('_id fullName')
                .lean();
            deliveryPartners.forEach(dp => {
                profiles.push({
                    _id: dp._id,
                    type: 'Delivery Partner',
                    category: 'Logistics',
                    businessName: dp.fullName || 'Delivery Partner'
                });
            });
        }

        res.json({ success: true, profiles });
    } catch (e) {
        console.error("Error in my-profiles:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// GET /api/shop/orders/pending - Lightweight poll for incoming unaccepted orders
router.get("/shop/orders/pending", verifyToken, async (req, res) => {
    try {
        const shopId = req.query.shopId;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id }).select('_id').lean();
        if (!shop) return res.status(403).json({ success: false, message: "Forbidden" });

        const orders = await Order.find({
            shopId,
            orderStatus: { $in: ['CREATED', 'ORDER_SHARED'] },
            $nor: [{ paymentType: 'PREPAID', paymentStatus: 'PENDING' }]
        })
            .select('-__v')
            .populate("customerId", "name username")
            .populate({
                path: "items.itemId",
                select: "name img.url product",
                populate: { path: "product", select: "productName img.url productImage" }
            })
            .sort({ createdAt: 1 })
            .limit(20)
            .lean();

        const mappedOrders = orders.map(obj => ({
            ...obj,
            totalAmount: obj.subtotalAmount || obj.totalAmount
        }));
        res.json({ success: true, orders: mappedOrders });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// GET /api/shop/orders
router.get("/shop/orders", verifyToken, async (req, res) => {
    try {
        const shopId = req.query.shopId;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        // Ensure user owns this shop
        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id }).select('_id').lean();
        if (!shop) return res.status(403).json({ success: false, message: "Forbidden" });

        const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 150));

        const orders = await Order.find({
            shopId,
            $nor: [{ paymentType: 'PREPAID', paymentStatus: 'PENDING' }, { orderStatus: 'PENDING_PAYMENT' }]
        })
            .select('-__v')
            .populate("customerId", "name username")
            .populate("deliveryPartnerId", "fullName phoneNumber")
            .populate({
                path: "items.itemId",
                select: "name img.url product",
                populate: { path: "product", select: "productName img.url productImage" }
            })
            .sort({ createdAt: -1 })
            .limit(limit)
            .lean();

        const mappedOrders = orders.map(obj => ({
            ...obj,
            totalAmount: obj.subtotalAmount || obj.totalAmount
        }));
        res.json({ success: true, orders: mappedOrders });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// GET /api/shop/billing/history (Paginated POS Billing History - 10 per page)
router.get("/shop/billing/history", verifyToken, async (req, res) => {
    try {
        const shopId = req.query.shopId;
        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id })
            .select("shopName location phone contactNumber ownerPhone gstNumber bazaar")
            .populate("bazaar", "name")
            .lean();
        if (!shop) return res.status(404).json({ success: false, message: "Shop not found" });

        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));
        const skip = (page - 1) * limit;

        const filter = {
            shopId: shop._id,
            orderId: /^PASR-(POS|HD)-/
        };

        const rawSearch = String(req.query.search || "").trim();
        if (rawSearch) {
            const escaped = rawSearch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const rx = new RegExp(escaped, "i");
            filter.$or = [
                { orderId: rx },
                { customerName: rx },
                { customerPhone: rx }
            ];
        }

        const [bills, totalCount] = await Promise.all([
            Order.find(filter)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            Order.countDocuments(filter)
        ]);

        let scratchCardMap = {};
        if (bills.length > 0) {
            const cards = await ScratchCard.find({
                order: { $in: bills.map(b => b._id) }
            }).select("order cardId coinName").lean();
            for (const c of cards) {
                if (c.order) {
                    scratchCardMap[String(c.order)] = {
                        cardId: c.cardId,
                        coinName: c.coinName
                    };
                }
            }
        }

        const enrichedBills = bills.map(b => ({
            ...b,
            scratchCard: scratchCardMap[String(b._id)] || null
        }));

        res.json({
            success: true,
            bills: enrichedBills,
            totalCount,
            page,
            limit,
            hasMore: skip + enrichedBills.length < totalCount,
            shopInfo: {
                shopName: shop.shopName || "PASR Partner Store",
                shopLocation: shop.location || (shop.bazaar && shop.bazaar.name) || "Local Bazaar",
                shopPhone: shop.phone || shop.contactNumber || shop.ownerPhone || "",
                shopGstNumber: shop.gstNumber && String(shop.gstNumber).trim() ? String(shop.gstNumber).trim() : null
            }
        });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// GET /api/shop/settings
router.get("/shop/settings", verifyToken, async (req, res) => {
    try {
        const { shopId } = req.query;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(404).json({ success: false, message: "Shop not found" });

        res.json({ success: true, shop });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// PUT /api/shop/settings
router.put("/shop/settings", verifyToken, async (req, res) => {
    try {
        const { shopId, shopName, shopDescription, category, location, openingTime, closingTime, upiId } = req.body;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(404).json({ success: false, message: "Shop not found" });

        if (shopName) shop.shopName = shopName;
        if (shopDescription !== undefined) shop.shopDescription = shopDescription;
        if (category) shop.category = category;
        if (location) shop.location = location;
        if (openingTime) shop.openingTime = openingTime;
        if (closingTime) shop.closingTime = closingTime;
        if (upiId !== undefined) shop.upiId = upiId;
        
        await shop.save();
        res.json({ success: true, message: "Settings saved successfully", shop });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// ==========================================
// MANAGE HOME DELIVERY (SHOP-OWNER MANAGED)
// ==========================================

// GET /api/shop/home-delivery
router.get("/shop/home-delivery", verifyToken, async (req, res) => {
    try {
        const { shopId } = req.query;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id })
            .select("shopName homeDeliveryAvailable deliveryEnabled serviceAreaRadius homeDeliverySettings category")
            .lean();
        if (!shop) return res.status(403).json({ success: false, message: "Forbidden" });

        const { normalizeShopDeliverySettings } = require("../utils/deliveryPricing");
        const homeDeliverySettings = normalizeShopDeliverySettings(shop);

        const limit = Math.min(300, Math.max(1, parseInt(req.query.limit, 10) || 150));

        const orders = await Order.find({
            shopId: shop._id,
            deliveryType: "HOME_DELIVERY",
            $nor: [{ paymentType: "PREPAID", paymentStatus: "PENDING" }, { orderStatus: "PENDING_PAYMENT" }]
        })
            .select("-__v")
            .populate("customerId", "name username address")
            .populate("deliveryPartnerId", "fullName phoneNumber")
            .sort({ createdAt: -1 })
            .limit(limit)
            .lean();

        const mappedOrders = orders.map(o => ({
            ...o,
            customerPhone: o.customerPhone || (o.customerId && o.customerId.username ? String(o.customerId.username) : ""),
            customerName: o.customerName && o.customerName !== "Guest"
                ? o.customerName
                : (o.customerId && o.customerId.name ? o.customerId.name : "Customer"),
            itemsCount: Array.isArray(o.items) ? o.items.reduce((acc, it) => acc + (it.quantity || 1), 0) : 0
        }));

        res.json({
            success: true,
            shopName: shop.shopName,
            homeDeliveryAvailable: shop.homeDeliveryAvailable !== false,
            serviceAreaRadius: homeDeliverySettings.serviceAreaRadius,
            homeDeliverySettings,
            orders: mappedOrders
        });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// PUT /api/shop/home-delivery/toggle
router.put("/shop/home-delivery/toggle", verifyToken, async (req, res) => {
    try {
        const { shopId, homeDeliveryAvailable } = req.body;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });
        if (typeof homeDeliveryAvailable !== "boolean") {
            return res.status(400).json({ success: false, message: "homeDeliveryAvailable boolean is required" });
        }

        const shop = await Shop.findOneAndUpdate(
            { _id: shopId, owner: req.user._id },
            { $set: { homeDeliveryAvailable } },
            { new: true }
        ).select("shopName homeDeliveryAvailable").lean();

        if (!shop) return res.status(404).json({ success: false, message: "Shop not found" });

        res.json({
            success: true,
            homeDeliveryAvailable: shop.homeDeliveryAvailable !== false,
            message: shop.homeDeliveryAvailable
                ? "Home delivery is now AVAILABLE for customers."
                : "Home delivery is now marked NOT AVAILABLE for customers."
        });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// PUT /api/shop/home-delivery/settings (Fix delivery charges, rain mode, night fees & requirements)
router.put("/shop/home-delivery/settings", verifyToken, async (req, res) => {
    try {
        const { shopId } = req.body;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(404).json({ success: false, message: "Shop not found" });

        const { normalizeShopDeliverySettings } = require("../utils/deliveryPricing");
        const current = normalizeShopDeliverySettings(shop);

        const clampNum = (val, fallback, min = 0, max = 100000) => {
            if (val === undefined || val === null || val === "") return fallback;
            const n = Number(val);
            if (!Number.isFinite(n)) return fallback;
            return Math.min(max, Math.max(min, n));
        };

        const body = req.body;
        const nextSettings = {
            useCustomPricing: typeof body.useCustomPricing === "boolean" ? body.useCustomPricing : current.useCustomPricing,
            baseCharge: clampNum(body.baseCharge, current.baseCharge, 0, 5000),
            baseKm: clampNum(body.baseKm, current.baseKm, 1, 50),
            extraPerKmCharge: clampNum(body.extraPerKmCharge, current.extraPerKmCharge, 0, 1000),
            minOrderAmount: clampNum(body.minOrderAmount, current.minOrderAmount, 0, 50000),
            freeDeliveryAbove: clampNum(body.freeDeliveryAbove, current.freeDeliveryAbove, 0, 100000),
            rainModeEnabled: typeof body.rainModeEnabled === "boolean" ? body.rainModeEnabled : current.rainModeEnabled,
            rainFee: clampNum(body.rainFee, current.rainFee, 0, 1000),
            lateNightFeeEnabled: typeof body.lateNightFeeEnabled === "boolean" ? body.lateNightFeeEnabled : current.lateNightFeeEnabled,
            lateNightFee: clampNum(body.lateNightFee, current.lateNightFee, 0, 1000),
            lateNightStartHour: Math.round(clampNum(body.lateNightStartHour, current.lateNightStartHour, 0, 23)),
            lateNightEndHour: Math.round(clampNum(body.lateNightEndHour, current.lateNightEndHour, 0, 23)),
            deliveryNote: body.deliveryNote !== undefined
                ? String(body.deliveryNote || "").trim().slice(0, 160)
                : current.deliveryNote
        };

        shop.homeDeliverySettings = nextSettings;
        if (body.serviceAreaRadius !== undefined && body.serviceAreaRadius !== "") {
            shop.serviceAreaRadius = clampNum(body.serviceAreaRadius, shop.serviceAreaRadius || 10, 1, 100);
        }

        await shop.save();

        const normalized = normalizeShopDeliverySettings(shop);
        res.json({
            success: true,
            serviceAreaRadius: normalized.serviceAreaRadius,
            homeDeliverySettings: normalized,
            message: "Home delivery charges & requirements saved successfully."
        });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/home-delivery/orders/:id/dispatch (Owner marks order out for self-delivery)
router.post("/shop/home-delivery/orders/:id/dispatch", verifyToken, async (req, res) => {
    try {
        const { shopId } = req.body;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id }).select("_id shopName").lean();
        if (!shop) return res.status(403).json({ success: false, message: "Forbidden" });

        const isObjectId = /^[0-9a-fA-F]{24}$/.test(req.params.id);
        const query = isObjectId ? { _id: req.params.id, shopId: shop._id } : { orderId: req.params.id, shopId: shop._id };

        const existing = await Order.findOne(query);
        if (!existing) return res.status(404).json({ success: false, message: "Order not found" });
        if (existing.deliveryType !== "HOME_DELIVERY") {
            return res.status(400).json({ success: false, message: "Only Home Delivery orders can be dispatched." });
        }
        if (["CANCELLED", "COMPLETED", "OUT_FOR_DELIVERY"].includes(existing.orderStatus)) {
            return res.status(400).json({
                success: false,
                message: existing.orderStatus === "OUT_FOR_DELIVERY"
                    ? "Order is already out for delivery."
                    : `Cannot dispatch order in ${existing.orderStatus} status.`
            });
        }

        const updatedOrder = await Order.findOneAndUpdate(
            { _id: existing._id, orderStatus: existing.orderStatus },
            {
                $set: {
                    selfDelivery: true,
                    orderStatus: "OUT_FOR_DELIVERY"
                }
            },
            { new: true }
        );

        if (!updatedOrder) {
            return res.status(409).json({ success: false, message: "Order state changed concurrently. Please refresh." });
        }

        orderBus.emit("ORDER_OUT_FOR_DELIVERY", updatedOrder);

        res.json({
            success: true,
            message: "Order marked as Out for Delivery (Shop Self Delivery).",
            order: updatedOrder
        });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// GET /api/shop/dashboard
router.get("/shop/dashboard", verifyToken, async (req, res) => {
    try {
        const shopId = req.query.shopId;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id }).select('_id').lean();
        if (!shop) return res.status(403).json({ success: false, message: "Forbidden" });

        const now = new Date();
        const istOffsetMs = 5.5 * 60 * 60 * 1000;
        const nowIST = new Date(now.getTime() + istOffsetMs);
        const startOfDay = new Date(Date.UTC(nowIST.getUTCFullYear(), nowIST.getUTCMonth(), nowIST.getUTCDate()) - istOffsetMs);
        const startOfMonth = new Date(Date.UTC(nowIST.getUTCFullYear(), nowIST.getUTCMonth(), 1) - istOffsetMs);

        const [aggResults, totalProductsCount] = await Promise.all([
            Order.aggregate([
                {
                    $match: {
                        shopId: shop._id,
                        $nor: [{ paymentType: 'PREPAID', paymentStatus: 'PENDING' }, { orderStatus: 'PENDING_PAYMENT' }]
                    }
                },
                {
                    $group: {
                        _id: null,
                        todaysOrders: {
                            $sum: {
                                $cond: [
                                    { $and: [{ $gte: ["$createdAt", startOfDay] }, { $ne: ["$orderStatus", "CANCELLED"] }] },
                                    1,
                                    0
                                ]
                            }
                        },
                        pendingOrders: {
                            $sum: {
                                $cond: [{ $in: ["$orderStatus", ['CREATED', 'ACCEPTED', 'PACKED', 'BROADCAST', 'ASSIGNED']] }, 1, 0]
                            }
                        },
                        readyForPickup: {
                            $sum: { $cond: [{ $eq: ["$orderStatus", "READY_FOR_DELIVERY"] }, 1, 0] }
                        },
                        cancelled: {
                            $sum: { $cond: [{ $eq: ["$orderStatus", "CANCELLED"] }, 1, 0] }
                        },
                        delivered: {
                            $sum: { $cond: [{ $in: ["$orderStatus", ['COMPLETED', 'DELIVERED']] }, 1, 0] }
                        },
                        revenue: {
                            $sum: {
                                $cond: [
                                    { $in: ["$orderStatus", ['COMPLETED', 'DELIVERED']] },
                                    { $ifNull: ["$subtotalAmount", { $ifNull: ["$totalAmount", 0] }] },
                                    0
                                ]
                            }
                        },
                        totalAmountSellToday: {
                            $sum: {
                                $cond: [
                                    { $and: [{ $gte: ["$createdAt", startOfDay] }, { $ne: ["$orderStatus", "CANCELLED"] }] },
                                    { $ifNull: ["$subtotalAmount", { $add: [{ $ifNull: ["$totalAmount", 0] }, { $ifNull: ["$coinDiscount", 0] }] }] },
                                    0
                                ]
                            }
                        },
                        totalAmountSellThisMonth: {
                            $sum: {
                                $cond: [
                                    { $and: [{ $gte: ["$createdAt", startOfMonth] }, { $ne: ["$orderStatus", "CANCELLED"] }] },
                                    { $ifNull: ["$subtotalAmount", { $add: [{ $ifNull: ["$totalAmount", 0] }, { $ifNull: ["$coinDiscount", 0] }] }] },
                                    0
                                ]
                            }
                        },
                        pendingSettlementCount: {
                            $sum: {
                                $cond: [
                                    { $and: [{ $eq: ["$orderStatus", "COMPLETED"] }, { $eq: ["$settlementStatus", "PENDING"] }] },
                                    1,
                                    0
                                ]
                            }
                        },
                        paymentToReceive: {
                            $sum: {
                                $cond: [
                                    { $and: [{ $eq: ["$orderStatus", "COMPLETED"] }, { $eq: ["$settlementStatus", "PENDING"] }] },
                                    {
                                        $cond: [
                                            {
                                                $or: [
                                                    { $in: ["$deliveryType", ["Self Pickup", "SELF_PICKUP", "SHOP_PICKUP"]] },
                                                    { $and: [{ $eq: ["$selfDelivery", true] }, { $ne: ["$paymentType", "PREPAID"] }] }
                                                ]
                                            },
                                            { $ifNull: ["$coinDiscount", 0] },
                                            {
                                                $add: [
                                                    { $ifNull: ["$subtotalAmount", { $add: [{ $ifNull: ["$totalAmount", 0] }, { $ifNull: ["$coinDiscount", 0] }] }] },
                                                    {
                                                        $cond: [
                                                            { $and: [{ $eq: ["$selfDelivery", true] }, { $eq: ["$paymentType", "PREPAID"] }] },
                                                            { $ifNull: ["$deliveryCharge", 0] },
                                                            0
                                                        ]
                                                    }
                                                ]
                                            }
                                        ]
                                    },
                                    0
                                ]
                            }
                        },
                        requestedPayout: {
                            $sum: {
                                $cond: [
                                    { $and: [{ $eq: ["$orderStatus", "COMPLETED"] }, { $eq: ["$settlementStatus", "REQUESTED"] }] },
                                    {
                                        $cond: [
                                            {
                                                $or: [
                                                    { $in: ["$deliveryType", ["Self Pickup", "SELF_PICKUP", "SHOP_PICKUP"]] },
                                                    { $and: [{ $eq: ["$selfDelivery", true] }, { $ne: ["$paymentType", "PREPAID"] }] }
                                                ]
                                            },
                                            { $ifNull: ["$coinDiscount", 0] },
                                            {
                                                $add: [
                                                    { $ifNull: ["$subtotalAmount", { $add: [{ $ifNull: ["$totalAmount", 0] }, { $ifNull: ["$coinDiscount", 0] }] }] },
                                                    {
                                                        $cond: [
                                                            { $and: [{ $eq: ["$selfDelivery", true] }, { $eq: ["$paymentType", "PREPAID"] }] },
                                                            { $ifNull: ["$deliveryCharge", 0] },
                                                            0
                                                        ]
                                                    }
                                                ]
                                            }
                                        ]
                                    },
                                    0
                                ]
                            }
                        }
                    }
                }
            ]),
            Item.countDocuments({ shop: shop._id })
        ]);

        const stats = aggResults[0] || {
            todaysOrders: 0,
            pendingOrders: 0,
            readyForPickup: 0,
            cancelled: 0,
            delivered: 0,
            revenue: 0,
            totalAmountSellToday: 0,
            totalAmountSellThisMonth: 0,
            pendingSettlementCount: 0,
            paymentToReceive: 0,
            requestedPayout: 0
        };

        res.json({
            success: true,
            dashboard: {
                todaysOrders: stats.todaysOrders,
                pendingOrders: stats.pendingOrders,
                readyForPickup: stats.readyForPickup,
                cancelled: stats.cancelled,
                delivered: stats.delivered,
                revenue: stats.revenue,
                totalAmountSellToday: stats.totalAmountSellToday,
                totalAmountSellThisMonth: stats.totalAmountSellThisMonth,
                pendingSettlementCount: stats.pendingSettlementCount,
                paymentToReceive: stats.paymentToReceive,
                requestedPayout: stats.requestedPayout,
                totalProductsCount,
                averagePreparationTime: 15
            }
        });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/orders/verify-otp
router.post("/shop/orders/verify-otp", verifyToken, async (req, res) => {
    try {
        const { orderId, otp, shopId } = req.body;
        if (!orderId || !otp || !shopId) return res.status(400).json({ success: false, message: "Missing fields" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Forbidden" });

        const order = await Order.findOne({ _id: orderId, shopId });
        if (!order) return res.status(404).json({ success: false, message: "Order not found" });

        if (order.deliveryOTP !== otp) {
            return res.status(400).json({ success: false, message: "Invalid OTP" });
        }

        order.orderStatus = 'COMPLETED';
        order.deliveredAt = new Date();
        if (order.paymentType === 'COD') {
            order.paymentStatus = 'COLLECTED';
        }
        await order.save();

        // Emit COMPLETED event to trigger customer notification
        orderBus.emit("ORDER_COMPLETED", order);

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

        res.json({ success: true, message: "OTP verified successfully", order });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// PUT /api/shop/orders/:id/status
router.put("/shop/orders/:id/status", verifyToken, async (req, res) => {
    try {
        const { status, shopId, reason } = req.body;
        if (!status || !shopId) return res.status(400).json({ success: false, message: "Missing fields" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Forbidden" });

        const isObjectId = /^[0-9a-fA-F]{24}$/.test(req.params.id);
        const query = isObjectId ? { _id: req.params.id, shopId } : { orderId: req.params.id, shopId };
        const order = await Order.findOne(query);
        
        if (!order) return res.status(404).json({ success: false, message: "Order not found" });

        // Prevent double processing for already cancelled/rejected orders
        if (order.orderStatus === 'CANCELLED' || order.orderStatus === 'REJECTED') {
            return res.status(400).json({ success: false, message: `Order is already ${order.orderStatus}` });
        }

        // ATOMIC LOCK: Optimistic Concurrency Control to prevent rapid click race conditions
        const lockedOrder = await Order.findOneAndUpdate(
            { _id: order._id, orderStatus: order.orderStatus },
            { $set: { orderStatus: status } },
            { new: true }
        );

        if (!lockedOrder) {
            return res.status(400).json({ success: false, message: "Order state has already been changed." });
        }

        // Handle Shop Cancellation / Rejection
        if (status === 'CANCELLED' || status === 'REJECTED') {
            // 1. Refund Coins (with secondary atomic lock to be absolutely safe)
            if (lockedOrder.coinDiscount && lockedOrder.coinDiscount > 0 && !lockedOrder.isRefunded) {
                const refundLock = await Order.findOneAndUpdate(
                    { _id: lockedOrder._id, isRefunded: { $ne: true } },
                    { $set: { isRefunded: true } }
                );
                if (refundLock) {
                    await Customer.updateOne(
                        { _id: lockedOrder.customerId },
                        { $inc: { coins: lockedOrder.coinDiscount } }
                    );
                }
            }

            // 2. Restock Inventory
            for (let orderItem of lockedOrder.items) {
                await Item.updateOne(
                    { _id: orderItem.itemId }, 
                    { $inc: { quantity: orderItem.quantity } }
                );
            }
            
            lockedOrder.cancellationReason = (typeof reason === 'string' && reason.trim())
                ? reason.trim()
                : (status === 'REJECTED' ? "Rejected by Shop" : "Cancelled by Shop");
            await lockedOrder.save();
        }

        // Handle Deferred Referral Reward
        if (status === 'COMPLETED' || status === 'DELIVERED') {
            const customer = await Customer.findById(lockedOrder.customerId);
            if (customer && customer.referredBy && !customer.referralRewardClaimed) {
                const updatedCustomer = await Customer.findOneAndUpdate(
                    { _id: customer._id, referralRewardClaimed: { $ne: true } },
                    { $set: { referralRewardClaimed: true } }
                );
                if (updatedCustomer) {
                    await Customer.updateOne(
                        { _id: customer.referredBy },
                        { $inc: { coins: 10, referralCount: 1 } }
                    );
                }
            }
        }

        // Emit corresponding orderBus event for real-time FCM notification dispatch
        switch (status) {
            case 'ACCEPTED':
                orderBus.emit("ORDER_ACCEPTED", lockedOrder);
                break;
            case 'REJECTED':
                orderBus.emit("ORDER_REJECTED", lockedOrder);
                break;
            case 'PACKED':
            case 'READY_FOR_DELIVERY':
                orderBus.emit("ORDER_PACKED", lockedOrder);
                break;
            case 'OUT_FOR_DELIVERY':
                orderBus.emit("ORDER_OUT_FOR_DELIVERY", lockedOrder);
                break;
            case 'COMPLETED':
            case 'DELIVERED':
                orderBus.emit("ORDER_COMPLETED", lockedOrder);
                break;
            case 'CANCELLED':
                orderBus.emit("ORDER_CANCELLED", { order: lockedOrder, cancelledBy: 'SHOP' });
                break;
            default:
                orderBus.emit("ORDER_STATUS_UPDATE", { order: lockedOrder, event: status });
                break;
        }

        const mappedOrder = lockedOrder.toObject();
        mappedOrder.totalAmount = mappedOrder.subtotalAmount || mappedOrder.totalAmount;

        res.json({ success: true, order: mappedOrder, message: "Order status updated" });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// GET /api/shop/products
router.get("/shop/products", verifyToken, async (req, res) => {
    try {
        const shopId = req.query.shopId;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const [products, shopDoc] = await Promise.all([
            Item.find({ shop: shopId })
                .select('-__v')
                .populate("product", "name productName category categories brand barcode img productImage discount")
                .lean(),
            Shop.findById(shopId).select("category").lean()
        ]);
        res.json({ success: true, shopCategory: shopDoc?.category || "", products });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// GET /api/shop/customers/lookup
router.get("/shop/customers/lookup", verifyToken, async (req, res) => {
    try {
        const { phone, shopId } = req.query;
        if (!phone || String(phone).trim().length < 10) {
            return res.status(400).json({ success: false, message: "Valid 10-digit mobile number required" });
        }
        
        const cleanPhone = String(phone).trim().replace(/\D/g, '').slice(-10);
        const customer = await Customer.findOne({ username: Number(cleanPhone) }).select('name username address pincode geometry').lean();

        // Check if first order (for free delivery eligibility)
        const FreeDeliveryUsage = require("../data/freeDeliveryUsage.js");
        const alreadyUsedFirstOrder = await FreeDeliveryUsage.findOne({ mobile: cleanPhone });
        const isFirstOrder = !alreadyUsedFirstOrder;

        // Fetch Shop-Specific Coin Balance (strict shop isolation + past purchase verification)
        let coinBalance = 0;
        let coinName = "Shop Coins";
        let hasPurchasedAtShop = false;
        let lastOrderAt = null;
        let lastOrderAmount = null;
        if (shopId) {
            await expireOverdueRewards({ customerPhone: cleanPhone, shopId });
            const [targetShop, balanceRecord, lastShopOrder] = await Promise.all([
                Shop.findById(shopId).select('shopName customCoinName').lean(),
                ShopCoinBalance.findOne(
                    customer
                        ? { shop: shopId, $or: [{ customer: customer._id }, { customerPhone: cleanPhone }] }
                        : { customerPhone: cleanPhone, shop: shopId }
                ).lean(),
                Order.findOne({
                    shopId: shopId,
                    customerPhone: cleanPhone,
                    orderStatus: { $nin: ['CANCELLED', 'REJECTED'] }
                }).sort({ createdAt: -1 }).select('createdAt totalAmount').lean()
            ]);
            if (targetShop) {
                coinName = targetShop.customCoinName || `${targetShop.shopName} Coins`;
            }
            hasPurchasedAtShop = Boolean(lastShopOrder || (balanceRecord && (balanceRecord.totalEarned || 0) > 0));
            if (lastShopOrder) {
                lastOrderAt = lastShopOrder.createdAt || null;
                lastOrderAmount = lastShopOrder.totalAmount || null;
            }
            if (balanceRecord && hasPurchasedAtShop) {
                coinBalance = balanceRecord.activeCoins || 0;
                if (balanceRecord.coinName) coinName = balanceRecord.coinName;
            }
        }

        if (!customer) {
            return res.json({
                success: true,
                registered: false,
                customer: null,
                hasPurchasedAtShop,
                lastOrderAt,
                lastOrderAmount,
                coinBalance,
                coinName,
                coinDiscountValue: Math.floor(coinBalance / 100)
            });
        }

        res.json({
            success: true,
            registered: true,
            hasPurchasedAtShop,
            lastOrderAt,
            lastOrderAmount,
            customer: {
                _id: customer._id,
                name: customer.name,
                phone: customer.username,
                address: customer.address || '',
                pincode: customer.pincode || '',
                geometry: customer.geometry || null,
                isFirstOrder
            },
            coinBalance,
            coinName,
            coinDiscountValue: Math.floor(coinBalance / 100)
        });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/calculate-delivery (Calculates from Shop's assigned Bazaar Hub)
router.post("/shop/calculate-delivery", verifyToken, async (req, res) => {
    try {
        const { shopId, customerCoordinates, customerAddress, subtotal = 0, isFirstOrder = false, items = [] } = req.body;
        if (!shopId) return res.status(400).json({ success: false, message: "Shop ID is required" });

        const shop = await Shop.findById(shopId).populate('bazaar');
        if (!shop) return res.status(404).json({ success: false, message: "Shop not found" });

        const { calculateDeliveryPricing, evaluateDeliveryPolicy } = require("../utils/deliveryPricing");
        const itemIds = Array.isArray(items) ? items.map(i => i.itemId || i._id).filter(Boolean) : [];
        const dbItems = itemIds.length > 0
            ? await Item.find({ _id: { $in: itemIds }, shop: shopId }).select("name itemCategory deliveryCategory deliveryType").lean()
            : [];

        const policy = evaluateDeliveryPolicy({
            shop,
            dbItems,
            subtotalAmount: Number(subtotal) || 0
        });

        if (!policy.meetsMinimumOrder) {
            return res.status(400).json({
                success: false,
                code: "MIN_FOOD_ORDER_REQUIRED",
                minOrderAmount: policy.minOrderAmount,
                subtotal: Number(subtotal) || 0,
                message: policy.minOrderErrorMessage
            });
        }

        // Extract Shop Bazaar Hub coordinates [lng, lat] (GeoJSON)
        let sLoc = null;
        let hubName = "Bazaar Hub";
        if (shop.bazaar && shop.bazaar.geometry && shop.bazaar.geometry.coordinates && shop.bazaar.geometry.coordinates.length === 2) {
            sLoc = shop.bazaar.geometry.coordinates; // [lng, lat]
            hubName = shop.bazaar.bazaarName || shop.bazaar.name || "Bazaar Hub";
        } else if (shop.geometry && shop.geometry.coordinates && shop.geometry.coordinates.length === 2) {
            sLoc = shop.geometry.coordinates; // [lng, lat]
            hubName = shop.shopName || "Shop";
        }

        // Helper to accurately extract [lng, lat] from diverse coord formats
        function parseToLngLat(coords) {
            if (!coords) return null;
            if (Array.isArray(coords) && coords.length >= 2) {
                let c0 = Number(coords[0]);
                let c1 = Number(coords[1]);
                if (isNaN(c0) || isNaN(c1)) return null;
                // In India: Latitude is ~6° to 38° N, Longitude is ~68° to 98° E
                if (c0 > 50 && c1 < 45) return [c0, c1]; // [lng, lat]
                if (c0 < 45 && c1 > 50) return [c1, c0]; // [lat, lng] -> convert to [lng, lat]
                return [c0, c1];
            }
            if (typeof coords === 'object' && coords.lat && coords.lng) {
                return [Number(coords.lng), Number(coords.lat)];
            }
            return null;
        }

        let cLoc = null; // Customer [lng, lat]

        // 1. If customerAddress is provided, forward geocode it for exact real-time address coordinates
        if (customerAddress && customerAddress.trim().length > 1) {
            const { forwardGeocode } = require("../utils/geocoder");
            try {
                const cleanAddr = customerAddress.trim();
                const queryText = (cleanAddr.toLowerCase().includes("jharkhand") || cleanAddr.toLowerCase().includes("india"))
                    ? cleanAddr 
                    : `${cleanAddr}, Jharkhand, India`;
                const geo = await forwardGeocode(queryText);
                if (geo && geo.body && geo.body.features && geo.body.features.length > 0) {
                    cLoc = geo.body.features[0].geometry.coordinates; // [lng, lat]
                }
            } catch (geoErr) {
                console.warn("[calculate-delivery] Forward geocode error:", geoErr.message);
            }
        }

        // 2. Fallback to customerCoordinates if address geocoding yielded nothing
        if (!cLoc && customerCoordinates) {
            cLoc = parseToLngLat(customerCoordinates);
        }

        if (!sLoc || !cLoc) {
            // Default 1.0 km tier fallback if coordinates unavailable
            const fallbackPricing = calculateDeliveryPricing(1.0, null, {
                isFoodOrder: policy.isFoodOrder,
                isNightHours: policy.isNightHours
            });
            const isFree = policy.allowFreeDelivery && (subtotal >= 150 || isFirstOrder);
            return res.json({
                success: true,
                hubName,
                distanceKm: 1.0,
                roundedDistance: 1,
                deliveryCharge: isFree ? 0 : fallbackPricing.customerCharge,
                standardCharge: fallbackPricing.customerCharge,
                ratePerKm: fallbackPricing.ratePerKm,
                nightCharge: fallbackPricing.nightCharge,
                isFoodOrder: policy.isFoodOrder,
                isNightHours: policy.isNightHours,
                freeDeliveryThreshold: policy.allowFreeDelivery ? 150 : null,
                isFreeDelivery: isFree
            });
        }

        const distanceUtil = require("../utils/distance");

        // calculateDistance expects (lat1, lon1, lat2, lon2, useGoogle)
        // cLoc is [lng, lat] -> cLoc[1] is lat, cLoc[0] is lng
        // sLoc is [lng, lat] -> sLoc[1] is lat, sLoc[0] is lng
        let distanceKm = await distanceUtil.calculateDistance(
            cLoc[1], cLoc[0],
            sLoc[1], sLoc[0],
            true
        );

        if (!isFinite(distanceKm) || isNaN(distanceKm) || distanceKm <= 0) {
            distanceKm = 0.5;
        }

        const pricing = calculateDeliveryPricing(distanceKm, null, {
            isFoodOrder: policy.isFoodOrder,
            isNightHours: policy.isNightHours
        });
        
        // Offers (first order free delivery, threshold free delivery) are ONLY available within 5 km
        // AND never allowed for food categories or quick/ice-cream items
        const shopAllowsFreeDelivery = policy.allowFreeDelivery;
        const isEligibleForOffers = distanceKm <= 5.0 && shopAllowsFreeDelivery;
        const effectiveIsFirstOrder = isEligibleForOffers && isFirstOrder;
        const freeDeliveryThreshold = shopAllowsFreeDelivery ? pricing.freeDeliveryThreshold : null;

        let isFree = false;
        let finalCharge = pricing.customerCharge;

        if (isEligibleForOffers && (effectiveIsFirstOrder || (freeDeliveryThreshold && subtotal >= freeDeliveryThreshold))) {
            finalCharge = 0;
            isFree = true;
        }

        res.json({
            success: true,
            hubName,
            distanceKm: pricing.rawDistance,
            roundedDistance: pricing.distance,
            deliveryCharge: finalCharge,
            standardCharge: pricing.customerCharge,
            ratePerKm: pricing.ratePerKm,
            nightCharge: pricing.nightCharge,
            isFoodOrder: policy.isFoodOrder,
            isNightHours: policy.isNightHours,
            freeDeliveryThreshold,
            isFreeDelivery: isFree,
            isEligibleForOffers
        });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/billing (Supports both Counter Pickup & Home Delivery from Bazaar)
router.post("/shop/billing", verifyToken, async (req, res) => {
    try {
        const { 
            shopId, 
            customerName, 
            customerPhone,
            customerAddress,
            deliveryType = "SHOP_PICKUP",
            deliveryCharge = 0,
            distanceKm = 0,
            items, 
            totalAmount,
            redeemCoins = 0,
            paymentMode = "CASH"
        } = req.body;

        if (!shopId || !items || items.length === 0) {
            return res.status(400).json({ success: false, message: "Missing required fields or empty cart" });
        }

        const cleanPhone = customerPhone ? String(customerPhone).trim().replace(/\D/g, '').slice(-10) : '';
        if (!cleanPhone || cleanPhone.length !== 10) {
            return res.status(400).json({ success: false, message: "Valid 10-digit customer mobile number is mandatory" });
        }
        if (!customerName || !String(customerName).trim()) {
            return res.status(400).json({ success: false, message: "Customer name is mandatory" });
        }
        const isHomeDeliveryReq = deliveryType === "HOME_DELIVERY";
        if (isHomeDeliveryReq && (!customerAddress || !String(customerAddress).trim())) {
            return res.status(400).json({ success: false, message: "Customer address is mandatory for Home Delivery" });
        }

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id }).populate('bazaar');
        if (!shop) return res.status(403).json({ success: false, message: "Forbidden" });
        if (!hasActiveSubscription(shop)) {
            return sendSubscriptionRequired(res, "Billing (POS)");
        }

        // Lookup existing customer profile if exists
        const customer = await Customer.findOne({ username: Number(cleanPhone) });

        // 1. Validate inventory & calculate subtotal BEFORE mutating balances or stock
        let subtotal = 0;
        const processedItems = [];
        const verifiedItemsToDeduct = [];
        const verifiedDbItems = [];

        for (let itemData of items) {
            const item = await Item.findOne({ _id: itemData.itemId, shop: shopId });
            if (!item) {
                return res.status(400).json({ success: false, message: `Item ${itemData.name} not found in inventory` });
            }
            const cleanSize = String(itemData.selectedSize || "").trim();
            const hasTrackedSizes = Array.isArray(item.sizeStock) && item.sizeStock.length > 0;
            const isSizedShop = isSizeEnabledCategory(shop.category);
            const hasLegacySizes = isSizedShop && Array.isArray(item.sizes) && item.sizes.length > 0;

            if (hasTrackedSizes) {
                if (!cleanSize) {
                    return res.status(400).json({ success: false, message: `Please select size for ${item.name || itemData.name}` });
                }
                const sizeEntry = item.sizeStock.find(s => s.size === cleanSize);
                if (!sizeEntry || sizeEntry.stock < itemData.quantity) {
                    return res.status(400).json({
                        success: false,
                        message: `Insufficient stock for ${item.name || itemData.name} (Size: ${cleanSize})`
                    });
                }
            } else if (hasLegacySizes) {
                if (!cleanSize) {
                    return res.status(400).json({ success: false, message: `Please select size for ${item.name || itemData.name}` });
                }
                if (item.quantity < itemData.quantity) {
                    return res.status(400).json({ success: false, message: `Insufficient stock for ${itemData.name}` });
                }
            } else if (item.quantity < itemData.quantity) {
                return res.status(400).json({ success: false, message: `Insufficient stock for ${itemData.name}` });
            }

            subtotal += itemData.price * itemData.quantity;
            verifiedDbItems.push(item);
            verifiedItemsToDeduct.push({
                itemId: item._id,
                qty: itemData.quantity,
                selectedSize: cleanSize,
                name: item.name || itemData.name
            });
            processedItems.push({
                itemId: item._id,
                name: item.name || itemData.name,
                price: itemData.price,
                quantity: itemData.quantity,
                selectedSize: cleanSize
            });
        }

        if (isHomeDeliveryReq) {
            const { evaluateDeliveryPolicy } = require("../utils/deliveryPricing");
            const billingPolicy = evaluateDeliveryPolicy({
                shop,
                dbItems: verifiedDbItems,
                subtotalAmount: subtotal
            });
            if (!billingPolicy.meetsMinimumOrder) {
                return res.status(400).json({
                    success: false,
                    code: "MIN_FOOD_ORDER_REQUIRED",
                    minOrderAmount: billingPolicy.minOrderAmount,
                    message: billingPolicy.minOrderErrorMessage
                });
            }
        }

        // 2. Process Coin Redemption atomically (Strict Shop Isolation: 100 coins = ₹1)
        let coinDiscount = 0;
        let actualCoinsDeducted = 0;
        const requestedCoins = Math.max(0, parseInt(redeemCoins) || 0);

        if (requestedCoins > 0) {
            await expireOverdueRewards({
                customerId: customer ? customer._id : undefined,
                customerPhone: cleanPhone,
                shopId: shop._id
            });

            const balanceQuery = customer
                ? {
                      shop: shop._id,
                      $or: [{ customer: customer._id }, { customerPhone: cleanPhone }]
                  }
                : { customerPhone: cleanPhone, shop: shop._id };
            const [balanceRecord, lastShopOrder] = await Promise.all([
                ShopCoinBalance.findOne(balanceQuery),
                Order.findOne({
                    shopId: shop._id,
                    customerPhone: cleanPhone,
                    orderStatus: { $nin: ['CANCELLED', 'REJECTED'] }
                }).select('_id').lean()
            ]);

            const hasPurchasedAtShop = Boolean(lastShopOrder || (balanceRecord && (balanceRecord.totalEarned || 0) > 0));
            if (!hasPurchasedAtShop || !balanceRecord || balanceRecord.activeCoins < requestedCoins) {
                return res.status(409).json({
                    success: false,
                    message: !hasPurchasedAtShop
                        ? "Coin discount is only available for returning customers who have previously purchased from this shop."
                        : "Customer's coins have expired or were already redeemed. Please re-enter mobile number to refresh balance."
                });
            }

            if (balanceRecord && balanceRecord.activeCoins > 0) {
                const maxAvailableCoins = balanceRecord.activeCoins;
                const coinsToUse = Math.min(requestedCoins, maxAvailableCoins);
                const discountAmount = Math.floor(coinsToUse / 100); // 100 coins = ₹1

                // Discount cannot exceed subtotal
                coinDiscount = Math.min(discountAmount, subtotal);
                actualCoinsDeducted = coinDiscount * 100;

                if (actualCoinsDeducted > 0) {
                    // Atomic balance guard prevents concurrent double-redemption
                    const updatedBalance = await ShopCoinBalance.findOneAndUpdate(
                        {
                            _id: balanceRecord._id,
                            activeCoins: { $gte: actualCoinsDeducted }
                        },
                        {
                            $inc: {
                                activeCoins: -actualCoinsDeducted,
                                totalRedeemed: actualCoinsDeducted
                            },
                            $set: { lastUpdated: new Date() }
                        },
                        { new: true }
                    );

                    if (!updatedBalance) {
                        return res.status(409).json({
                            success: false,
                            message: "Coin balance changed or already redeemed. Please refresh customer lookup and try again."
                        });
                    }

                    // FIFO atomic deduction across unexpired CREDIT_SCRATCH batches
                    let remainingToDeduct = actualCoinsDeducted;
                    const batchQuery = {
                        $or: [
                            ...(customer ? [{ customer: customer._id }] : []),
                            { customerPhone: cleanPhone }
                        ],
                        shop: shop._id,
                        type: 'CREDIT_SCRATCH',
                        isExpired: false,
                        remainingCoins: { $gt: 0 },
                        expiresAt: { $gt: new Date() }
                    };
                    const batches = await CoinTransaction.find(batchQuery).sort({ expiresAt: 1, createdAt: 1 });

                    for (let batch of batches) {
                        if (remainingToDeduct <= 0) break;
                        const take = Math.min(batch.remainingCoins, remainingToDeduct);
                        const deductedBatch = await CoinTransaction.findOneAndUpdate(
                            { _id: batch._id, remainingCoins: { $gte: take }, isExpired: false },
                            { $inc: { remainingCoins: -take } },
                            { new: true }
                        );
                        if (deductedBatch) {
                            remainingToDeduct -= take;
                        }
                    }

                    // Update campaign stats
                    await ScratchCardCampaign.updateOne(
                        { shop: shop._id },
                        { $inc: { totalCoinsRedeemed: actualCoinsDeducted } }
                    );
                }
            }
        }

        // 3. Deduct verified item stock atomically (including per-size stock)
        const deductedEntries = [];
        for (const entry of verifiedItemsToDeduct) {
            const decRes = await decrementItemInventory({
                itemId: entry.itemId,
                qty: entry.qty,
                selectedSize: entry.selectedSize,
                name: entry.name
            });
            if (!decRes.ok) {
                await revertInventoryUpdates(deductedEntries);
                return res.status(409).json({
                    success: false,
                    message: decRes.message || `Insufficient stock for ${entry.name}`
                });
            }
            deductedEntries.push(entry);
        }

        const isHomeDelivery = deliveryType === "HOME_DELIVERY";
        const cleanPaymentMode = String(paymentMode || "CASH").trim().toUpperCase() === "ONLINE" ? "ONLINE" : "CASH";
        const finalDeliveryCharge = isHomeDelivery ? Number(deliveryCharge || 0) : 0;
        const finalTotal = Math.max(0, (subtotal - coinDiscount) + finalDeliveryCharge);

        // Create the POS / Home Delivery Order
        const newOrder = new Order({
            orderId: isHomeDelivery 
                ? `PASR-HD-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`
                : `PASR-POS-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`,
            shopId: shop._id,
            bazaar: shop.bazaar ? shop.bazaar._id : undefined,
            customerName: String(customerName).trim(),
            customerPhone: cleanPhone,
            deliveryAddress: String(customerAddress || "").trim() || (isHomeDelivery ? "" : "In-Store Pickup"),
            items: processedItems,
            subtotalAmount: subtotal,
            totalAmount: finalTotal,
            deliveryType: isHomeDelivery ? "HOME_DELIVERY" : "SHOP_PICKUP",
            deliveryCharge: finalDeliveryCharge,
            paymentType: cleanPaymentMode,
            paymentStatus: cleanPaymentMode === "ONLINE" ? "VERIFIED" : (isHomeDelivery ? "PENDING" : "COLLECTED"),
            orderStatus: isHomeDelivery ? "PLACED" : "COMPLETED",
            selfDelivery: false,
            settlementStatus: "PENDING",
            coinDiscount: coinDiscount
        });

        await newOrder.save();

        // Log Coin Redemption Transaction if coins were used
        if (actualCoinsDeducted > 0) {
            await CoinTransaction.create({
                customer: customer ? customer._id : null,
                customerPhone: cleanPhone,
                shop: shop._id,
                type: 'DEBIT_REDEMPTION',
                coins: actualCoinsDeducted,
                coinName: shop.customCoinName || `${shop.shopName} Coins`,
                order: newOrder._id,
                description: `Redeemed ${actualCoinsDeducted} coins for ₹${coinDiscount} discount on bill ${newOrder.orderId}`
            });
        }

        // 2. Auto Scratch Card Generation (Only for Verified & Subscribed Shops)
        let generatedScratchCard = null;
        const marketingAccess = checkShopMarketingAccess(shop);

        if (marketingAccess.canAccess) {
            const campaign = await ScratchCardCampaign.findOne({ shop: shop._id, isActive: true });
            if (campaign) {
                // Secure server-side reward calculation
                function calculateScratchReward(camp, billSubtotal) {
                    if (camp.rewardType === 'RUPEE_SLABS') {
                        const slabs = (Array.isArray(camp.rupeeRewardSlabs) && camp.rupeeRewardSlabs.length > 0)
                            ? camp.rupeeRewardSlabs
                            : [{ minPurchaseAmount: camp.minBillAmount || 100, minRewardRupees: 1, maxRewardRupees: 10, validityDays: camp.cardValidityDays || 7 }];
                        const eligibleSlabs = slabs
                            .filter(s => billSubtotal >= Number(s.minPurchaseAmount || 0))
                            .sort((a, b) => Number(b.minPurchaseAmount || 0) - Number(a.minPurchaseAmount || 0));
                        if (eligibleSlabs.length === 0) return null;
                        const matched = eligibleSlabs[0];
                        const minR = Math.max(1, Math.min(Math.round(Number(matched.minRewardRupees || 1)), Math.round(Number(matched.maxRewardRupees || 1))));
                        const maxR = Math.max(minR, Math.round(Number(matched.maxRewardRupees || minR)));
                        const rupeesWon = Math.floor(Math.random() * (maxR - minR + 1)) + minR;
                        return {
                            coins: rupeesWon * 100, // 100 coins = ₹1 discount on next purchase
                            rupeesWon,
                            isBetterLuck: false,
                            validityDays: Math.max(1, Math.round(Number(matched.validityDays || camp.cardValidityDays || 7)))
                        };
                    }
                    if (billSubtotal < (camp.minBillAmount || 0)) return null;
                    if (camp.rewardType === 'FIXED') {
                        const coins = Math.max(0, camp.fixedCoins || 0);
                        return { coins, rupeesWon: coins / 100, isBetterLuck: coins <= 0, validityDays: camp.cardValidityDays || 7 };
                    }
                    const tiers = camp.rewardTiers && camp.rewardTiers.length > 0 ? camp.rewardTiers : [
                        { minCoins: 100, maxCoins: 500, probability: 60, isBetterLuck: false },
                        { minCoins: 500, maxCoins: 1500, probability: 25, isBetterLuck: false },
                        { minCoins: 1500, maxCoins: 3000, probability: 10, isBetterLuck: false },
                        { minCoins: 0, maxCoins: 0, probability: 5, isBetterLuck: true }
                    ];
                    const totalP = tiers.reduce((s, t) => s + (Number(t.probability) || 0), 0);
                    const rand = Math.random() * (totalP > 0 ? totalP : 100);
                    let sum = 0;
                    for (let t of tiers) {
                        sum += Number(t.probability) || 0;
                        if (rand <= sum) {
                            if (t.isBetterLuck || t.maxCoins === 0) {
                                return { coins: 0, rupeesWon: 0, isBetterLuck: true, validityDays: camp.cardValidityDays || 7 };
                            }
                            const min = Math.min(t.minCoins, t.maxCoins);
                            const max = Math.max(t.minCoins, t.maxCoins);
                            const coins = Math.floor(Math.random() * (max - min + 1)) + min;
                            return { coins, rupeesWon: coins / 100, isBetterLuck: false, validityDays: camp.cardValidityDays || 7 };
                        }
                    }
                    return { coins: 100, rupeesWon: 1, isBetterLuck: false, validityDays: camp.cardValidityDays || 7 };
                }

                const reward = calculateScratchReward(campaign, subtotal);
                if (reward) {
                    const cardValidityDays = reward.validityDays || campaign.cardValidityDays || 7;
                    const coinExpiryDays = campaign.rewardType === 'RUPEE_SLABS'
                        ? cardValidityDays
                        : (campaign.coinExpiryDays || cardValidityDays || 30);
                    const cardExpiresAt = new Date(Date.now() + cardValidityDays * 24 * 60 * 60 * 1000);
                    const cardId = `SC-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 10000)}`;
                    const coinName = campaign.coinName || (shop.customCoinName || `${shop.shopName} Coins`);

                    const scratchCard = await ScratchCard.create({
                        cardId,
                        shop: shop._id,
                        customer: customer ? customer._id : null,
                        customerPhone: cleanPhone,
                        order: newOrder._id,
                        billNumber: newOrder.orderId,
                        billAmount: subtotal,
                        coinName,
                        rewardCoins: reward.coins,
                        isBetterLuckNextTime: reward.isBetterLuck,
                        status: 'UNSCRATCHED',
                        cardExpiresAt,
                        coinExpiryDays
                    });

                    await ScratchCardCampaign.updateOne(
                        { shop: shop._id },
                        { $inc: { totalCardsIssued: 1 } }
                    );

                    generatedScratchCard = {
                        cardId: scratchCard.cardId,
                        coinName: scratchCard.coinName,
                        expiresAt: scratchCard.cardExpiresAt,
                        validityDays: cardValidityDays
                    };
                }
            }
        }

        res.json({ 
            success: true, 
            message: isHomeDelivery ? "Home delivery order placed & assigned to PASR delivery fleet!" : "Bill generated successfully", 
            order: newOrder,
            coinDiscount,
            actualCoinsDeducted,
            scratchCard: generatedScratchCard,
            shopName: shop.shopName,
            shopLocation: shop.location || (shop.bazaar ? shop.bazaar.name : "Local Bazaar"),
            shopPhone: shop.phone || shop.contactNumber || shop.ownerPhone || (req.user?.username ? String(req.user.username) : ''),
            shopGstNumber: (shop.gstNumber && String(shop.gstNumber).trim()) ? String(shop.gstNumber).trim().toUpperCase() : ''
        });
    } catch (e) {
        console.error("Billing error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/products
router.post("/shop/products", verifyToken, async (req, res) => {
    try {
        const { shopId, productId, price, originalPrice, stock, discountPercent, offerName, quantity, inStock, status, deliveryType, maxDeliveryDistance, availableForDelivery, canDeliverByBike, name, category, description, image, images, barcode, sizeStock, sizes } = req.body;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });
        if (!productId && !name) return res.status(400).json({ success: false, message: "Missing productId or name" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Forbidden" });

        const cleanBarcode = barcode ? String(barcode).trim() : '';

        // Prevent duplicate registration: check if product with this barcode or productId already exists in this shop
        let existingItem = null;
        if (cleanBarcode) {
            existingItem = await Item.findOne({
                shop: shopId,
                barcode: cleanBarcode
            }).populate("product");
        }
        if (!existingItem && productId) {
            existingItem = await Item.findOne({
                shop: shopId,
                product: productId
            }).populate("product");
        }

        if (existingItem) {
            const existingName = existingItem.name || existingItem.product?.name || "this item";
            return res.status(409).json({
                success: false,
                alreadyRegistered: true,
                message: `Product "${existingName}" is already registered in your shop catalogue. Please update the existing product instead of creating a duplicate.`,
                existingProduct: existingItem
            });
        }

        const sizeMeta = normalizeSizeInventory({
            shopCategory: shop.category,
            sizeStock,
            sizes,
            fallbackStock: stock !== undefined ? stock : 1
        });

        // Item model fields: shop, product, price, quantity (number), discount, isActive, barcode
        const newItem = new Item({
            shop: shopId,
            price: price || 0,
            quantity: sizeMeta.hasSizeStock ? sizeMeta.totalQuantity : (stock !== undefined ? stock : 1),
            sizes: sizeMeta.sizes,
            sizeStock: sizeMeta.sizeStock,
            discount: discountPercent || 0,
            isActive: inStock !== false,
            deliveryType: deliveryType || 'standard',
            maxDeliveryDistance: maxDeliveryDistance ? parseInt(maxDeliveryDistance) : 10,
            availableForDelivery: availableForDelivery !== false,
            canDeliverByBike: canDeliverByBike !== false,
            name: name,
            itemCategory: category,
            description: description,
            barcode: cleanBarcode
        });

        if (productId) {
            newItem.product = productId;
        }

        let uploadedImages = [];
        const { cloudinary } = require('../cloud_con');
        
        // Handle array of images
        const itemUploadOptions = {
            folder: 'pasr_items',
            transformation: [{ width: 800, height: 800, crop: "limit", quality: "auto:good" }],
            format: 'webp'
        };
        if (images && Array.isArray(images) && images.length > 0) {
            for (let img of images) {
                if (typeof img === 'string') {
                    if (img.startsWith('data:image')) {
                        const uploadRes = await cloudinary.uploader.upload(img, itemUploadOptions);
                        uploadedImages.push({ url: uploadRes.secure_url, filename: uploadRes.public_id });
                    } else {
                        uploadedImages.push({ url: img });
                    }
                }
            }
        } else if (image && typeof image === 'string') {
            if (image.startsWith('data:image')) {
                const uploadRes = await cloudinary.uploader.upload(image, itemUploadOptions);
                uploadedImages.push({ url: uploadRes.secure_url, filename: uploadRes.public_id });
            } else {
                uploadedImages.push({ url: image });
            }
        }

        if (uploadedImages.length > 0) {
            newItem.img = uploadedImages[0];
            if (uploadedImages.length > 1) {
                newItem.extraImages = uploadedImages.slice(1);
            }
        }

        await newItem.save();
        shop.items.push(newItem._id);
        await shop.save();

        // Auto-sync uploaded/selected image to community registry
        if (uploadedImages.length > 0 && name) {
            try {
                const canonical = normalizeItemName(name);
                const existing = await ItemImageRegistry.findOne({
                    $or: [{ imageUrl: uploadedImages[0].url }, { canonicalName: canonical }]
                });
                if (existing) {
                    existing.usageCount = (existing.usageCount || 1) + 1;
                    await existing.save();
                } else {
                    await ItemImageRegistry.create({
                        canonicalName: canonical,
                        displayName: name,
                        description: description || "",
                        imageUrl: uploadedImages[0].url,
                        publicId: uploadedImages[0].filename || `item_${Date.now()}`,
                        itemCategory: category || shop.category || 'General',
                        usageCount: 1,
                        locked: false
                    });
                }
            } catch (regErr) {
                console.warn("ItemImageRegistry auto-sync error:", regErr.message);
            }
        }

        res.json({ success: true, product: newItem });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// GET /api/shop/products/barcode
router.get("/shop/products/barcode", verifyToken, async (req, res) => {
    try {
        const barcodeRaw = req.query.barcode || req.query.code || "";
        const barcode = String(barcodeRaw).trim();
        if (!barcode) return res.status(400).json({ success: false, message: "Missing barcode" });

        const cleanStr = barcode.replace(/^\][a-z0-9]{2}/i, '').replace(/[^a-zA-Z0-9]/g, '');
        const cleanNoZeros = cleanStr.replace(/^0+/, '');
        const padded13 = cleanNoZeros.padStart(13, '0');

        const searchCodes = [barcode, cleanStr, cleanNoZeros, padded13].filter((v, i, a) => v && v.length >= 3 && a.indexOf(v) === i);

        // 1. Look for products registered by ANY shop in PASR platform (Shop A, etc.)
        const existingShopItem = await Item.findOne({
            barcode: { $in: searchCodes },
            $or: [
                { name: { $exists: true, $ne: "" } },
                { product: { $exists: true, $ne: null } }
            ]
        }).populate("product").sort({ updatedAt: -1, createdAt: -1 });

        if (existingShopItem) {
            const name = existingShopItem.name || existingShopItem.product?.name || "";
            const imgUrl = existingShopItem.img?.url || existingShopItem.product?.img?.url || existingShopItem.product?.image || "";
            const extra = (existingShopItem.extraImages || []).map(i => i.url).filter(Boolean);
            const allImages = [imgUrl, ...extra].filter(Boolean);

            if (name) {
                return res.json({
                    success: true,
                    found: true,
                    source: "pasr_community",
                    product: {
                        barcode: barcode,
                        productId: existingShopItem.product?._id || existingShopItem._id,
                        name: name,
                        brand: existingShopItem.product?.brand || "",
                        category: existingShopItem.itemCategory || existingShopItem.product?.category || "",
                        description: existingShopItem.description || existingShopItem.product?.description || "",
                        image: imgUrl,
                        images: allImages,
                        registeredByShop: existingShopItem.shop
                    }
                });
            }
        }

        // 2. Look in MasterProduct catalog
        const masterProd = await MasterProduct.findOne({
            barcode: { $in: searchCodes }
        });

        if (masterProd) {
            const imgUrl = masterProd.img?.url || masterProd.image || "";
            return res.json({
                success: true,
                found: true,
                source: "pasr_catalog",
                product: {
                    barcode: barcode,
                    productId: masterProd._id,
                    name: masterProd.name,
                    brand: masterProd.brand || "",
                    category: masterProd.category || "",
                    description: masterProd.description || "",
                    image: imgUrl,
                    images: imgUrl ? [imgUrl] : []
                }
            });
        }

        return res.json({ success: true, found: false });
    } catch (e) {
        console.error("Barcode lookup error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// GET /api/shop/products/search
router.get("/shop/products/search", verifyToken, async (req, res) => {
    try {
        const { q, category } = req.query;
        if (!q || q.trim().length < 2) return res.json({ success: true, suggestions: [] });

        const searchRegex = new RegExp(q.trim(), "i");
        const canonicalQuery = normalizeItemName(q.trim());
        const canonicalRegex = new RegExp("^" + canonicalQuery, "i");

        // 1. Search Master Products
        const masterProducts = await MasterProduct.find({
            $or: [
                { name: searchRegex },
                { brand: searchRegex },
                { barcode: q.trim() }
            ]
        }).limit(20).lean();

        // 2. Search Item Image Registry (shared images from other shops)
        const registryQuery = {
            $or: [
                { displayName: searchRegex },
                { canonicalName: canonicalRegex }
            ]
        };
        if (category && category !== 'All') {
            registryQuery.itemCategory = new RegExp(category, "i");
        }
        const registryItems = await ItemImageRegistry.find(registryQuery).sort({ usageCount: -1 }).limit(25).lean();

        // 3. Search Items from other shops (populated with product)
        const otherShopItems = await Item.find({
            $or: [
                { name: searchRegex },
                { barcode: q.trim() }
            ]
        }).populate("product").limit(20).lean();

        // Merge and deduplicate by image URL and name
        const seenUrls = new Set();
        const suggestions = [];

        // Add Master Products
        for (const mp of masterProducts) {
            const imgUrl = mp.img?.url || mp.image;
            if (imgUrl && !seenUrls.has(imgUrl)) {
                seenUrls.add(imgUrl);
                suggestions.push({
                    _id: mp._id,
                    name: mp.name,
                    brand: mp.brand || '',
                    category: mp.category || '',
                    description: mp.description || '',
                    barcode: mp.barcode || '',
                    image: imgUrl,
                    img: { url: imgUrl, filename: mp.img?.filename || '' },
                    source: 'catalog'
                });
            }
        }

        // Add Community Image Registry
        for (const reg of registryItems) {
            if (reg.imageUrl && !seenUrls.has(reg.imageUrl)) {
                seenUrls.add(reg.imageUrl);
                suggestions.push({
                    _id: reg._id,
                    name: reg.displayName,
                    brand: '',
                    category: reg.itemCategory || '',
                    description: reg.description || '',
                    image: reg.imageUrl,
                    img: { url: reg.imageUrl, filename: reg.publicId },
                    source: 'community',
                    usageCount: reg.usageCount || 1
                });
            }
        }

        // Add items from other shops
        for (const it of otherShopItems) {
            const itName = it.name || it.product?.name || '';
            const imgUrl = it.img?.url || it.product?.img?.url || it.product?.image || '';
            if (itName && (!seenUrls.has(imgUrl) || !imgUrl)) {
                if (imgUrl) seenUrls.add(imgUrl);
                suggestions.push({
                    _id: it.product?._id || it._id,
                    name: itName,
                    brand: it.product?.brand || '',
                    category: it.itemCategory || it.product?.category || '',
                    description: it.description || it.product?.description || '',
                    barcode: it.barcode || it.product?.barcode || '',
                    image: imgUrl,
                    img: { url: imgUrl, filename: it.img?.filename || '' },
                    source: 'other_shops'
                });
            }
        }

        res.json({ success: true, suggestions: suggestions.slice(0, 10) });
    } catch (e) {
        console.error("Product search error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});
// PUT /api/shop/products/:id
router.put("/shop/products/:id", verifyToken, async (req, res) => {
    try {
        const { shopId, price, stock, discountPercent, name, category, description, image, images, deliveryType, maxDeliveryDistance, availableForDelivery, canDeliverByBike, barcode, sizeStock, sizes } = req.body;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Forbidden" });

        const item = await Item.findOne({ _id: req.params.id, shop: shopId });
        if (!item) return res.status(404).json({ success: false, message: "Item not found" });

        if (name !== undefined) item.name = name;
        if (category !== undefined) item.itemCategory = category;
        if (description !== undefined) item.description = description;
        if (barcode !== undefined && String(barcode).trim() !== '') {
            const cleanBc = String(barcode).trim();
            const existingOther = await Item.findOne({
                shop: shopId,
                barcode: cleanBc,
                _id: { $ne: req.params.id }
            });
            if (existingOther) {
                return res.status(409).json({
                    success: false,
                    message: `Barcode ${cleanBc} is already assigned to another product ("${existingOther.name || 'Item'}").`
                });
            }
            item.barcode = cleanBc;
        } else if (barcode !== undefined) {
            item.barcode = '';
        }
        if (image !== undefined || images !== undefined) {
            let uploadedImages = [];
            const { cloudinary } = require('../cloud_con');

            const itemUploadOptions = {
                folder: 'pasr_items',
                transformation: [{ width: 800, height: 800, crop: "limit", quality: "auto:good" }],
                format: 'webp'
            };
            if (images && Array.isArray(images) && images.length > 0) {
                for (let img of images) {
                    if (typeof img === 'string') {
                        if (img.startsWith('data:image')) {
                            const uploadRes = await cloudinary.uploader.upload(img, itemUploadOptions);
                            uploadedImages.push({ url: uploadRes.secure_url, filename: uploadRes.public_id });
                        } else {
                            uploadedImages.push({ url: img });
                        }
                    }
                }
            } else if (image && typeof image === 'string') {
                if (image.startsWith('data:image')) {
                    const uploadRes = await cloudinary.uploader.upload(image, itemUploadOptions);
                    uploadedImages.push({ url: uploadRes.secure_url, filename: uploadRes.public_id });
                } else {
                    uploadedImages.push({ url: image });
                }
            }

            if (uploadedImages.length > 0) {
                item.img = uploadedImages[0];
                item.extraImages = uploadedImages.length > 1 ? uploadedImages.slice(1) : [];
            } else if (images && Array.isArray(images) && images.length === 0) {
                item.img = { url: '', filename: '' };
                item.extraImages = [];
            }
        }
        if (price !== undefined) item.price = price;
        if (isSizeEnabledCategory(shop.category) && (sizeStock !== undefined || sizes !== undefined)) {
            const sizeMeta = normalizeSizeInventory({
                shopCategory: shop.category,
                sizeStock,
                sizes,
                fallbackStock: stock !== undefined ? stock : item.quantity
            });
            if (sizeStock !== undefined) {
                item.sizeStock = sizeMeta.sizeStock;
                item.sizes = sizeMeta.sizes;
                item.quantity = sizeMeta.hasSizeStock ? sizeMeta.totalQuantity : (stock !== undefined ? stock : 0);
            } else {
                item.sizes = sizeMeta.sizes;
                if (stock !== undefined) item.quantity = stock;
            }
        } else if (stock !== undefined) {
            item.quantity = stock;
        }
        if (discountPercent !== undefined) item.discount = discountPercent;
        if (deliveryType !== undefined) item.deliveryType = deliveryType;
        if (maxDeliveryDistance !== undefined) item.maxDeliveryDistance = parseInt(maxDeliveryDistance);
        if (availableForDelivery !== undefined) item.availableForDelivery = availableForDelivery;
        if (canDeliverByBike !== undefined) item.canDeliverByBike = canDeliverByBike;

        await item.save();
        res.json({ success: true, product: item });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

// DELETE /api/shop/products/:id
router.delete("/shop/products/:id", verifyToken, async (req, res) => {
    try {
        const { shopId } = req.query;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Forbidden" });

        const item = await Item.findOneAndDelete({ _id: req.params.id, shop: shopId });
        if (!item) return res.status(404).json({ success: false, message: "Item not found" });

        shop.items.pull(req.params.id);
        await shop.save();

        res.json({ success: true, message: "Item deleted successfully" });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

router.post("/shop/request-payout", verifyToken, async (req, res) => {
    try {
        const targetShopId = req.body?.shopId || req.query?.shopId;
        const shop = targetShopId
            ? await Shop.findOne({ _id: targetShopId, owner: req.user._id })
            : await Shop.findOne({ owner: req.user._id });
        if (!shop) {
            return res.status(404).json({ success: false, message: "Shop not found." });
        }

        const TransactionHistory = require("../data/transactionHistory");
        
        // 1. Find the orders that make up this payout
        const unsettledOrders = await Order.find({
            shopId: shop._id,
            orderStatus: 'COMPLETED',
            settlementStatus: { $in: ['PENDING', 'REQUESTED'] }
        });

        if (unsettledOrders.length === 0) {
            return res.status(400).json({ success: false, message: "No eligible completed orders found for payout." });
        }

        let payoutAmount = 0;
        const processedOrders = [];

        for (let order of unsettledOrders) {
            let earningsForShop = 0;
            const isSelfHandledCash =
                (!!order.selfDelivery && order.paymentType !== 'PREPAID') ||
                order.deliveryType === 'Self Pickup' ||
                order.deliveryType === 'SELF_PICKUP' ||
                order.deliveryType === 'SHOP_PICKUP';
            const actualItemPrice = order.subtotalAmount || ((order.totalAmount || 0) + (order.coinDiscount || 0));

            if (isSelfHandledCash) {
                earningsForShop = order.coinDiscount || 0;
            } else if (order.selfDelivery && order.paymentType === 'PREPAID') {
                earningsForShop = actualItemPrice + (order.deliveryCharge || 0);
            } else {
                earningsForShop = actualItemPrice;
            }
            payoutAmount += earningsForShop;
            processedOrders.push(order);
        }

        if (payoutAmount <= 0) {
            return res.status(400).json({ success: false, message: "Your net payout balance is zero or negative." });
        }

        // Check if there is already a pending payout request
        const existingPending = await TransactionHistory.findOne({
            shopId: shop._id,
            type: 'PAYOUT_TO_SHOP',
            status: 'PENDING'
        });

        if (existingPending) {
            return res.status(400).json({ success: false, message: "You already have a pending payout request." });
        }

        const orderIds = processedOrders.map(o => o.orderId);

        // 2. Create a PENDING Payout Transaction for manual approval
        await TransactionHistory.create({
            shopId: shop._id,
            type: 'PAYOUT_TO_SHOP',
            amount: payoutAmount,
            status: 'PENDING',
            metadata: {
                upiId: shop.upiId || 'Not Provided',
                ordersSettled: orderIds,
                requestDate: new Date()
            }
        });

        // 3. Mark ALL processed Orders as REQUESTED so they don't stick around in PENDING
        await Order.updateMany(
            { _id: { $in: processedOrders.map(o => o._id) } },
            { $set: { settlementStatus: 'REQUESTED' } }
        );

        res.json({ success: true, message: `Payout request for ₹${payoutAmount.toFixed(2)} submitted successfully.` });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: "Failed to process payout request." });
    }
});

// ==========================================
// SHOP MARKETING & REWARDS ENDPOINTS
// ==========================================

// GET /api/shop/marketing/overview
router.get("/shop/marketing/overview", verifyToken, async (req, res) => {
    try {
        const { shopId } = req.query;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });

        const access = checkShopMarketingAccess(shop);

        let campaign = await ScratchCardCampaign.findOne({ shop: shop._id });
        if (!campaign) {
            campaign = await ScratchCardCampaign.create({
                shop: shop._id,
                coinName: shop.customCoinName || `${shop.shopName} Coins`,
                minBillAmount: 100,
                rewardType: 'RUPEE_SLABS',
                rupeeRewardSlabs: [
                    { label: "Standard Reward", minPurchaseAmount: 100, minRewardRupees: 1, maxRewardRupees: 10, validityDays: 7 }
                ],
                fixedCoins: 500,
                cardValidityDays: 7,
                coinExpiryDays: 7,
                isActive: true
            });
        } else if (!Array.isArray(campaign.rupeeRewardSlabs) || campaign.rupeeRewardSlabs.length === 0) {
            campaign.rupeeRewardSlabs = [
                {
                    label: "Standard Reward",
                    minPurchaseAmount: campaign.minBillAmount || 100,
                    minRewardRupees: 1,
                    maxRewardRupees: 10,
                    validityDays: campaign.cardValidityDays || 7
                }
            ];
            await campaign.save();
        }

        // Aggregate real-time stats
        const totalCardsIssued = campaign.totalCardsIssued || 0;
        const totalCardsScratched = campaign.totalCardsScratched || 0;
        const totalCoinsIssued = campaign.totalCoinsIssued || 0;
        const totalCoinsRedeemed = campaign.totalCoinsRedeemed || 0;
        const totalCoinsExpired = campaign.totalCoinsExpired || 0;
        const totalExpenseRupees = (totalCoinsRedeemed / 100).toFixed(2);

        res.json({
            success: true,
            access,
            shop: {
                _id: shop._id,
                shopName: shop.shopName,
                verified: Boolean(shop.verified || shop.isVerified),
                subscription: shop.subscription,
                customCoinName: shop.customCoinName || `${shop.shopName} Coins`
            },
            banners: Array.isArray(shop.shopImage) ? shop.shopImage : [],
            campaign,
            stats: {
                totalCardsIssued,
                totalCardsScratched,
                totalCoinsIssued,
                totalCoinsRedeemed,
                totalCoinsExpired,
                totalExpenseRupees
            }
        });
    } catch (e) {
        console.error("Marketing overview error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/marketing/banners - Upload promotional banners (Max 10)
router.post("/shop/marketing/banners", verifyToken, upload.array("banners", 10), async (req, res) => {
    try {
        const { shopId } = req.body;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });

        // Access Gate: Must be verified AND have active subscription
        const access = checkShopMarketingAccess(shop);
        if (!access.canAccess) {
            return res.status(403).json({
                success: false,
                code: access.lockReason,
                message: access.lockReason === 'VERIFICATION_REQUIRED'
                    ? "Shop verification required to upload banners."
                    : "Active PASR Partner Pro subscription required to manage promotional banners."
            });
        }

        shop.shopImage = Array.isArray(shop.shopImage) ? shop.shopImage : [];
        if (req.files && req.files.length) {
            for (let file of req.files) {
                if (shop.shopImage.length >= 10) break;
                shop.shopImage.push({ url: file.path, filename: file.filename });
            }
            await shop.save();
        }

        res.json({
            success: true,
            message: "Banners uploaded successfully",
            banners: shop.shopImage
        });
    } catch (e) {
        console.error("Banner upload error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// DELETE /api/shop/marketing/banners/:index
router.delete("/shop/marketing/banners/:index", verifyToken, async (req, res) => {
    try {
        const { shopId } = req.query;
        const index = parseInt(req.params.index, 10);
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });

        // Access Gate
        const access = checkShopMarketingAccess(shop);
        if (!access.canAccess) {
            return res.status(403).json({
                success: false,
                code: access.lockReason,
                message: "Active subscription and verified status required to edit banners."
            });
        }

        if (Array.isArray(shop.shopImage) && shop.shopImage[index]) {
            const removed = shop.shopImage.splice(index, 1);
            if (removed[0] && removed[0].filename) {
                try { await cloudinary.uploader.destroy(removed[0].filename); } catch (err) {}
            }
            await shop.save();
        }

        res.json({
            success: true,
            message: "Banner deleted successfully",
            banners: shop.shopImage
        });
    } catch (e) {
        console.error("Banner delete error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/marketing/campaign - Configure Scratch & Earn Campaign
router.post("/shop/marketing/campaign", verifyToken, async (req, res) => {
    try {
        const { 
            shopId, 
            coinName, 
            minBillAmount, 
            rewardType, 
            fixedCoins, 
            rewardTiers,
            rupeeRewardSlabs,
            cardValidityDays, 
            coinExpiryDays, 
            isActive 
        } = req.body;

        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });

        // Access Gate: Must be verified AND have active subscription
        const access = checkShopMarketingAccess(shop);
        if (!access.canAccess) {
            return res.status(403).json({
                success: false,
                code: access.lockReason,
                message: access.lockReason === 'VERIFICATION_REQUIRED'
                    ? "Shop verification required to configure Scratch & Earn rewards."
                    : "Active PASR Partner Pro subscription required to configure reward campaigns."
            });
        }

        let campaign = await ScratchCardCampaign.findOne({ shop: shop._id });
        if (!campaign) {
            campaign = new ScratchCardCampaign({ shop: shop._id });
        }

        if (coinName !== undefined) {
            campaign.coinName = String(coinName).trim();
            shop.customCoinName = String(coinName).trim();
            await shop.save();
        }
        if (minBillAmount !== undefined) campaign.minBillAmount = Math.max(1, Number(minBillAmount));
        if (rewardType !== undefined && ['RUPEE_SLABS', 'FIXED', 'RANDOM'].includes(rewardType)) {
            campaign.rewardType = rewardType;
        }
        if (Array.isArray(rupeeRewardSlabs)) {
            const sanitizedSlabs = rupeeRewardSlabs
                .map((s, idx) => {
                    const minPurchaseAmount = Math.max(1, Math.round(Number(s.minPurchaseAmount || 100)));
                    const minR = Math.max(1, Math.round(Number(s.minRewardRupees || 1)));
                    const maxR = Math.max(minR, Math.round(Number(s.maxRewardRupees || minR)));
                    const validityDays = Math.max(1, Math.round(Number(s.validityDays || cardValidityDays || 7)));
                    return {
                        label: String(s.label || `Rule ${idx + 1}`).trim() || `Rule ${idx + 1}`,
                        minPurchaseAmount,
                        minRewardRupees: minR,
                        maxRewardRupees: maxR,
                        validityDays
                    };
                })
                .sort((a, b) => a.minPurchaseAmount - b.minPurchaseAmount);
            if (sanitizedSlabs.length > 0) {
                campaign.rupeeRewardSlabs = sanitizedSlabs;
                campaign.minBillAmount = sanitizedSlabs[0].minPurchaseAmount;
                campaign.cardValidityDays = sanitizedSlabs[0].validityDays;
                campaign.coinExpiryDays = sanitizedSlabs[0].validityDays;
            }
        }
        if (fixedCoins !== undefined) campaign.fixedCoins = Math.max(0, Number(fixedCoins));
        if (Array.isArray(rewardTiers)) campaign.rewardTiers = rewardTiers;
        if (cardValidityDays !== undefined) campaign.cardValidityDays = Math.max(1, Number(cardValidityDays));
        if (coinExpiryDays !== undefined) campaign.coinExpiryDays = Math.max(1, Number(coinExpiryDays));
        if (isActive !== undefined) campaign.isActive = Boolean(isActive);

        await campaign.save();

        res.json({
            success: true,
            message: "Scratch & Earn campaign updated successfully",
            campaign
        });
    } catch (e) {
        console.error("Campaign update error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// ==================== SHOP SUBSCRIPTION PLANS & RAZORPAY (0% EXTRA FEE) ====================

const SUBSCRIPTION_PLANS = {
    FREE_TRIAL: {
        id: "FREE_TRIAL",
        name: "1-Month Free Plan",
        durationLabel: "1 Month Free",
        durationDays: 30,
        priceInr: 0,
        monthlyRateInr: 0,
        badge: "First Month Free"
    },
    PRO_MONTHLY: {
        id: "PRO_MONTHLY",
        name: "1-Month Plan",
        durationLabel: "1 Month",
        durationDays: 30,
        priceInr: 299,
        monthlyRateInr: 299,
        badge: "Monthly"
    },
    PRO_HALF_YEAR: {
        id: "PRO_HALF_YEAR",
        name: "6-Month Plan",
        durationLabel: "6 Months",
        durationDays: 180,
        priceInr: 1650, // ₹275/month × 6 months
        monthlyRateInr: 275,
        badge: "₹275/mo"
    },
    PRO_ANNUAL: {
        id: "PRO_ANNUAL",
        name: "1-Year Plan",
        durationLabel: "1 Year",
        durationDays: 365,
        priceInr: 2999,
        monthlyRateInr: 250,
        badge: "Best Value"
    }
};

function computeExtendedValidity(existingSubscription, durationDays) {
    const now = new Date();
    const existingEnd =
        existingSubscription &&
        existingSubscription.status === "ACTIVE" &&
        existingSubscription.validUntil &&
        new Date(existingSubscription.validUntil) > now
            ? new Date(existingSubscription.validUntil)
            : now;
    return new Date(existingEnd.getTime() + durationDays * 24 * 60 * 60 * 1000);
}

// GET /api/shop/subscription - Get current subscription status & plan catalog
router.get("/shop/subscription", verifyToken, async (req, res) => {
    try {
        const shopId = req.query.shopId;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const [shop, ownerDoc] = await Promise.all([
            Shop.findOne({ _id: shopId, owner: req.user._id }).select("shopName subscription").lean(),
            Customer.findById(req.user._id).select("name username").lean()
        ]);
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });

        const sub = shop.subscription || {};
        const now = new Date();
        const isActive = Boolean(sub.status === "ACTIVE" && sub.validUntil && new Date(sub.validUntil) > now);
        const hasUsedFreeTrial = Boolean(sub.hasUsedFreeTrial || sub.subscribedAt);

        res.json({
            success: true,
            shopName: shop.shopName,
            ownerName: ownerDoc?.name || shop.shopName || "Shop Owner",
            ownerPhone: ownerDoc?.username ? String(ownerDoc.username) : "",
            isActive,
            hasUsedFreeTrial,
            subscription: {
                status: isActive ? "ACTIVE" : (sub.validUntil ? "EXPIRED" : "INACTIVE"),
                plan: sub.plan || "FREE",
                validUntil: sub.validUntil || null,
                paymentId: sub.paymentId || null,
                subscribedAt: sub.subscribedAt || null,
                lastAmountPaid: sub.lastAmountPaid || 0
            },
            plans: Object.values(SUBSCRIPTION_PLANS)
        });
    } catch (e) {
        console.error("Get subscription error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/subscription/claim-free - One-time 1-month ₹0 free trial claim
router.post("/shop/subscription/claim-free", verifyToken, async (req, res) => {
    try {
        const { shopId } = req.body;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const existingShop = await Shop.findOne({ _id: shopId, owner: req.user._id }).select("subscription").lean();
        if (!existingShop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });

        const now = new Date();
        const plan = SUBSCRIPTION_PLANS.FREE_TRIAL;
        const validUntil = computeExtendedValidity(existingShop.subscription, plan.durationDays);

        // Atomic one-time free trial guard
        const updatedShop = await Shop.findOneAndUpdate(
            {
                _id: shopId,
                owner: req.user._id,
                "subscription.hasUsedFreeTrial": { $ne: true },
                "subscription.subscribedAt": null
            },
            {
                $set: {
                    "subscription.status": "ACTIVE",
                    "subscription.plan": plan.id,
                    "subscription.validUntil": validUntil,
                    "subscription.paymentId": `FREE_TRIAL_${Date.now()}`,
                    "subscription.subscribedAt": now,
                    "subscription.hasUsedFreeTrial": true,
                    "subscription.lastAmountPaid": 0
                }
            },
            { new: true }
        );

        if (!updatedShop) {
            return res.status(400).json({
                success: false,
                message: "Your 1-month free plan has already been claimed for this shop. Please choose a paid plan below."
            });
        }

        res.json({
            success: true,
            message: `1-Month Free Plan activated until ${validUntil.toDateString()}!`,
            subscription: updatedShop.subscription
        });
    } catch (e) {
        console.error("Free trial claim error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/subscription/create-order - Create exact-rupee Razorpay order (NO 2% fee added)
router.post("/shop/subscription/create-order", verifyToken, async (req, res) => {
    try {
        const { shopId, planId } = req.body;
        if (!shopId || !planId) {
            return res.status(400).json({ success: false, message: "Missing shopId or planId" });
        }

        const plan = SUBSCRIPTION_PLANS[String(planId)];
        if (!plan || plan.priceInr <= 0) {
            return res.status(400).json({ success: false, message: "Invalid paid subscription plan selected." });
        }

        const [shop, ownerDoc] = await Promise.all([
            Shop.findOne({ _id: shopId, owner: req.user._id }).select("shopName subscription").lean(),
            Customer.findById(req.user._id).select("name username").lean()
        ]);
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });

        const Razorpay = require("razorpay");
        const rzp = new Razorpay({
            key_id: process.env.RAZORPAY_KEY_ID,
            key_secret: process.env.RAZORPAY_KEY_SECRET
        });

        // Exact amount in rupees -> paise with ZERO extra 2% gateway surcharge
        const exactAmountPaise = Math.round(plan.priceInr * 100);
        const rzpOrder = await rzp.orders.create({
            amount: exactAmountPaise,
            currency: "INR",
            receipt: `SUB_${String(shop._id).slice(-6)}_${Date.now()}`,
            notes: {
                type: "SHOP_SUBSCRIPTION",
                shopId: String(shop._id),
                planId: plan.id,
                priceInr: String(plan.priceInr)
            }
        });

        res.json({
            success: true,
            plan,
            razorpay: {
                orderId: rzpOrder.id,
                amount: rzpOrder.amount,
                amountInr: plan.priceInr,
                currency: rzpOrder.currency,
                keyId: process.env.RAZORPAY_KEY_ID,
                prefill: {
                    name: ownerDoc?.name || shop.shopName || "Shop Owner",
                    contact: ownerDoc?.username ? String(ownerDoc.username) : ""
                }
            }
        });
    } catch (e) {
        console.error("Create subscription Razorpay order error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/subscription/verify-payment - Verify Razorpay HMAC + Order amount and activate plan
router.post("/shop/subscription/verify-payment", verifyToken, async (req, res) => {
    try {
        const { shopId, planId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
        if (!shopId || !planId || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
            return res.status(400).json({ success: false, message: "Missing required Razorpay payment details." });
        }

        const plan = SUBSCRIPTION_PLANS[String(planId)];
        if (!plan || plan.priceInr <= 0) {
            return res.status(400).json({ success: false, message: "Invalid subscription plan." });
        }

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });

        // Idempotency: prevent double-crediting the same payment
        if (shop.subscription?.paymentId === razorpay_payment_id) {
            return res.json({
                success: true,
                message: "Subscription already activated for this payment.",
                subscription: shop.subscription
            });
        }

        const crypto = require("crypto");
        const secret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
        const expectedSignature = crypto
            .createHmac("sha256", secret)
            .update(`${razorpay_order_id}|${razorpay_payment_id}`)
            .digest("hex");

        if (expectedSignature !== razorpay_signature) {
            return res.status(400).json({ success: false, message: "Invalid payment signature. Verification failed." });
        }

        // Cross-verify exact order amount & shopId with Razorpay API
        const Razorpay = require("razorpay");
        const rzp = new Razorpay({
            key_id: process.env.RAZORPAY_KEY_ID,
            key_secret: secret
        });
        const rzpOrder = await rzp.orders.fetch(razorpay_order_id);
        const expectedPaise = Math.round(plan.priceInr * 100);

        if (
            !rzpOrder ||
            rzpOrder.amount !== expectedPaise ||
            (rzpOrder.notes?.shopId && String(rzpOrder.notes.shopId) !== String(shop._id)) ||
            (rzpOrder.notes?.planId && String(rzpOrder.notes.planId) !== plan.id)
        ) {
            return res.status(400).json({ success: false, message: "Payment order mismatch detected." });
        }

        const now = new Date();
        const validUntil = computeExtendedValidity(shop.subscription, plan.durationDays);

        shop.subscription = {
            status: "ACTIVE",
            plan: plan.id,
            validUntil,
            paymentId: razorpay_payment_id,
            lastOrderId: razorpay_order_id,
            lastAmountPaid: plan.priceInr,
            subscribedAt: now,
            hasUsedFreeTrial: true
        };

        await shop.save();

        res.json({
            success: true,
            message: `${plan.name} (₹${plan.priceInr}) activated until ${validUntil.toDateString()}!`,
            subscription: shop.subscription
        });
    } catch (e) {
        console.error("Verify subscription payment error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// Keep legacy endpoint safely gated so paid plans cannot be activated without Razorpay
router.post("/shop/subscription/subscribe", verifyToken, async (req, res) => {
    return res.status(400).json({
        success: false,
        message: "Direct activation is disabled. Please claim the 1-month free plan or pay via Razorpay."
    });
});

// ==================== SHOP STAFF & ATTENDANCE MANAGEMENT ====================

function getISTDateKey(date = new Date()) {
    const istMs = date.getTime() + 5.5 * 60 * 60 * 1000;
    return new Date(istMs).toISOString().slice(0, 10);
}

function parseISTDateAndTime(dateKey, hhmm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
    if (!m) return null;
    const hh = String(Math.min(23, Math.max(0, parseInt(m[1], 10)))).padStart(2, "0");
    const mm = String(Math.min(59, Math.max(0, parseInt(m[2], 10)))).padStart(2, "0");
    const parsed = new Date(`${dateKey}T${hh}:${mm}:00+05:30`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// GET /api/shop/staff - List shop staff & daily attendance
router.get("/shop/staff", verifyToken, async (req, res) => {
    try {
        const shopId = req.query.shopId;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id }).select("shopName openingTime closingTime subscription").lean();
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });
        if (!hasActiveSubscription(shop)) {
            return sendSubscriptionRequired(res, "Manage Staff");
        }

        const now = new Date();
        const dateKey = req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date))
            ? String(req.query.date)
            : getISTDateKey(now);

        const [staffList, attendanceRecords] = await Promise.all([
            ShopStaff.find({ shop: shop._id }).sort({ createdAt: 1 }).lean(),
            StaffAttendance.find({ shop: shop._id, dateKey }).lean()
        ]);

        const attendanceByStaff = {};
        for (const rec of attendanceRecords) {
            attendanceByStaff[String(rec.staff)] = rec;
        }

        res.json({
            success: true,
            dateKey,
            serverNow: now.toISOString(),
            shopName: shop.shopName,
            staff: staffList,
            attendanceByStaff
        });
    } catch (e) {
        console.error("Get shop staff error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/staff - Add a new staff member
router.post("/shop/staff", verifyToken, async (req, res) => {
    try {
        const { shopId, name, phone, role, expectedShiftStart, accessPermissions } = req.body;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });
        if (!name || !String(name).trim()) {
            return res.status(400).json({ success: false, message: "Staff name is required" });
        }

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });
        if (!hasActiveSubscription(shop)) {
            return sendSubscriptionRequired(res, "Manage Staff");
        }

        const cleanShift = /^\d{1,2}:\d{2}$/.test(String(expectedShiftStart || "").trim())
            ? String(expectedShiftStart).trim()
            : (shop.openingTime || "09:00");

        const perms = accessPermissions && typeof accessPermissions === "object" ? {
            billing: Boolean(accessPermissions.billing),
            orders: Boolean(accessPermissions.orders),
            products: Boolean(accessPermissions.products),
            customers: Boolean(accessPermissions.customers),
            attendance: Boolean(accessPermissions.attendance)
        } : undefined;

        const staff = await ShopStaff.create({
            shop: shop._id,
            name: String(name).trim(),
            phone: String(phone || "").trim(),
            role: String(role || "Staff").trim() || "Staff",
            expectedShiftStart: cleanShift,
            ...(perms ? { accessPermissions: perms } : {})
        });

        res.json({ success: true, staff });
    } catch (e) {
        console.error("Add shop staff error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// PUT /api/shop/staff/:id - Update staff details / permissions
router.put("/shop/staff/:id", verifyToken, async (req, res) => {
    try {
        const { shopId, name, phone, role, expectedShiftStart, isActive, accessPermissions } = req.body;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });
        if (!hasActiveSubscription(shop)) {
            return sendSubscriptionRequired(res, "Manage Staff");
        }

        const staff = await ShopStaff.findOne({ _id: req.params.id, shop: shop._id });
        if (!staff) return res.status(404).json({ success: false, message: "Staff member not found" });

        if (name !== undefined && String(name).trim()) staff.name = String(name).trim();
        if (phone !== undefined) staff.phone = String(phone || "").trim();
        if (role !== undefined && String(role).trim()) staff.role = String(role).trim();
        if (expectedShiftStart !== undefined && /^\d{1,2}:\d{2}$/.test(String(expectedShiftStart).trim())) {
            staff.expectedShiftStart = String(expectedShiftStart).trim();
        }
        if (isActive !== undefined) staff.isActive = Boolean(isActive);
        if (accessPermissions && typeof accessPermissions === "object") {
            staff.accessPermissions = {
                billing: Boolean(accessPermissions.billing),
                orders: Boolean(accessPermissions.orders),
                products: Boolean(accessPermissions.products),
                customers: Boolean(accessPermissions.customers),
                attendance: Boolean(accessPermissions.attendance)
            };
        }

        await staff.save();
        res.json({ success: true, staff });
    } catch (e) {
        console.error("Update shop staff error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// DELETE /api/shop/staff/:id - Delete a staff member
router.delete("/shop/staff/:id", verifyToken, async (req, res) => {
    try {
        const shopId = req.query.shopId || req.body?.shopId;
        if (!shopId) return res.status(400).json({ success: false, message: "Missing shopId" });

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });
        if (!hasActiveSubscription(shop)) {
            return sendSubscriptionRequired(res, "Manage Staff");
        }

        const deleted = await ShopStaff.findOneAndDelete({ _id: req.params.id, shop: shop._id });
        if (!deleted) return res.status(404).json({ success: false, message: "Staff member not found" });

        await StaffAttendance.deleteMany({ shop: shop._id, staff: deleted._id });
        res.json({ success: true, message: "Staff member deleted" });
    } catch (e) {
        console.error("Delete shop staff error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/staff/attendance - Mark or update attendance with automatic current-time deduction
router.post("/shop/staff/attendance", verifyToken, async (req, res) => {
    try {
        const { shopId, staffId, date, status = "PRESENT", arrivalTime, useCurrentTime, notes } = req.body;
        if (!shopId || !staffId) {
            return res.status(400).json({ success: false, message: "Missing shopId or staffId" });
        }

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });
        if (!hasActiveSubscription(shop)) {
            return sendSubscriptionRequired(res, "Staff Attendance");
        }

        const staff = await ShopStaff.findOne({ _id: staffId, shop: shop._id });
        if (!staff) return res.status(404).json({ success: false, message: "Staff member not found" });

        const now = new Date();
        const dateKey = date && /^\d{4}-\d{2}-\d{2}$/.test(String(date))
            ? String(date)
            : getISTDateKey(now);

        const cleanStatus = ["PRESENT", "LATE", "HALF_DAY", "ABSENT"].includes(status) ? status : "PRESENT";
        const expectedStart = staff.expectedShiftStart || "09:00";

        let updatePayload;
        if (cleanStatus === "ABSENT") {
            updatePayload = {
                status: "ABSENT",
                checkInAt: null,
                checkOutAt: null,
                expectedStartTime: expectedStart,
                lateMinutes: 0,
                deductedFromNowMinutes: 0,
                workedMinutes: 0,
                markedAt: now,
                notes: String(notes || "").trim()
            };
        } else {
            let checkInAt = now;
            if (!useCurrentTime && arrivalTime) {
                const parsedHHMM = parseISTDateAndTime(dateKey, arrivalTime);
                if (parsedHHMM) {
                    checkInAt = parsedHHMM;
                } else {
                    const parsedIso = new Date(arrivalTime);
                    if (!Number.isNaN(parsedIso.getTime())) checkInAt = parsedIso;
                }
            }

            // Deduct arrival time from current time right now: (now - checkInAt)
            const deductedFromNowMinutes = Math.max(0, Math.round((now.getTime() - checkInAt.getTime()) / 60000));

            // Also compute late minutes relative to expected shift start
            const shiftStartDate = parseISTDateAndTime(dateKey, expectedStart);
            const lateMinutes = shiftStartDate
                ? Math.max(0, Math.round((checkInAt.getTime() - shiftStartDate.getTime()) / 60000))
                : 0;

            const finalStatus = cleanStatus === "PRESENT" && lateMinutes > 0 ? "LATE" : cleanStatus;

            updatePayload = {
                status: finalStatus,
                checkInAt,
                checkOutAt: null,
                expectedStartTime: expectedStart,
                lateMinutes,
                deductedFromNowMinutes,
                workedMinutes: 0,
                markedAt: now,
                notes: String(notes || "").trim()
            };
        }

        const attendance = await StaffAttendance.findOneAndUpdate(
            { shop: shop._id, staff: staff._id, dateKey },
            { $set: updatePayload },
            { upsert: true, new: true }
        );

        res.json({
            success: true,
            serverNow: now.toISOString(),
            attendance
        });
    } catch (e) {
        console.error("Mark staff attendance error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

// POST /api/shop/staff/attendance/checkout - Mark check-out and deduct check-in from now
router.post("/shop/staff/attendance/checkout", verifyToken, async (req, res) => {
    try {
        const { shopId, staffId, date } = req.body;
        if (!shopId || !staffId) {
            return res.status(400).json({ success: false, message: "Missing shopId or staffId" });
        }

        const shop = await Shop.findOne({ _id: shopId, owner: req.user._id });
        if (!shop) return res.status(403).json({ success: false, message: "Shop not found or forbidden" });
        if (!hasActiveSubscription(shop)) {
            return sendSubscriptionRequired(res, "Staff Attendance");
        }

        const now = new Date();
        const dateKey = date && /^\d{4}-\d{2}-\d{2}$/.test(String(date))
            ? String(date)
            : getISTDateKey(now);

        const record = await StaffAttendance.findOne({ shop: shop._id, staff: staffId, dateKey });
        if (!record || !record.checkInAt) {
            return res.status(400).json({ success: false, message: "Staff member has not checked in for this date yet." });
        }

        const workedMinutes = Math.max(0, Math.round((now.getTime() - new Date(record.checkInAt).getTime()) / 60000));
        record.checkOutAt = now;
        record.workedMinutes = workedMinutes;
        await record.save();

        res.json({
            success: true,
            serverNow: now.toISOString(),
            attendance: record
        });
    } catch (e) {
        console.error("Staff checkout error:", e);
        res.status(500).json({ success: false, message: e.message });
    }
});

module.exports = router;
