const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const shopSchema = new Schema({
    shopName: {
        type: String,
        required: true,
        maxlength: 50
    },
    shopDescription: {
        type: String,
        maxlength: 500,
        default: ""
    },
    upiScanner: {
        url: String,
        filename: String
    },
    openingTime: {
        type: String, // e.g. "09:00"
    },
    closingTime: {
        type: String, // e.g. "21:00"
    },
    shopImage: {
        type: Array, // [{url: "...", filename: "..."}]
        required: true
    },
    category: {
        type: String,
        required: true // e.g., "Grocery", "Electronics", etc.
    },
    location: {
        type: String, // Text address
        required: true
    },
    bazaar: {
        type: Schema.Types.ObjectId,
        ref: "Bazaar"
    },
    owner: {
        type: Schema.Types.ObjectId,
        required: true,
        ref: "Customer"
    },
    geometry: {
        type: {
            type: String,
            enum: ['Point'],
            required: true
        },
        coordinates: {
            type: [Number], // [lng, lat]
            required: true
        }
    },
    verified: {
        type: Boolean,
        default: false
    },
    commissionPercentage: {
        type: Number,
        default: 0
    },
    verifiedBy: {
        type: String, // Admin name
        default: ""
    },
    reviews: [
        {
            type: Schema.Types.ObjectId,
            ref: "Review"
        }
    ],
    items: [
        {
            type: Schema.Types.ObjectId,
            ref: "Item"
        }
    ],
    createdAt: {
        type: Date,
        default: Date.now
    },
    dueToPasr: { type: Number, default: 0 },
    isSponsored: { type: Boolean, default: false },
    upiId: { type: String, default: "" },
    isActive: { type: Boolean, default: true },   // Owner manually sets shop open/closed
    isHoliday: { type: Boolean, default: false },  // Owner sets holiday today
    allowFreeDelivery: { type: Boolean, default: true }, // Admin controls whether shop participates in free delivery promos
    gstNumber: { type: String, default: "" },
    deliveryEnabled: { type: Boolean, default: false },
    homeDeliveryAvailable: { type: Boolean, default: true }, // Owner toggle: Home Delivery Available / Not Available
    serviceAreaRadius: { type: Number, default: 10 },
    homeDeliverySettings: {
        useCustomPricing: { type: Boolean, default: false },
        baseCharge: { type: Number, default: 20 },
        baseKm: { type: Number, default: 2 },
        extraPerKmCharge: { type: Number, default: 10 },
        minOrderAmount: { type: Number, default: 0 },
        freeDeliveryAbove: { type: Number, default: 0 },
        rainModeEnabled: { type: Boolean, default: false },
        rainFee: { type: Number, default: 15 },
        lateNightFeeEnabled: { type: Boolean, default: false },
        lateNightFee: { type: Number, default: 20 },
        lateNightStartHour: { type: Number, default: 21 },
        lateNightEndHour: { type: Number, default: 9 },
        deliveryNote: { type: String, trim: true, default: "" }
    },
    isFarmer: { type: Boolean, default: false },
    aiCatalogCredits: { type: Number, default: 5 },
    totalAiCatalogsGenerated: { type: Number, default: 0 },
    lastAiCreditRefillDate: { type: Date, default: Date.now },
    isVerified: { type: Boolean, default: false },
    customCoinName: { type: String, trim: true, default: "" },
    subscription: {
        status: {
            type: String,
            enum: ['ACTIVE', 'INACTIVE', 'EXPIRED'],
            default: 'INACTIVE'
        },
        plan: {
            type: String,
            default: 'FREE'
        },
        validUntil: {
            type: Date,
            default: null
        },
        paymentId: {
            type: String,
            default: null
        },
        subscribedAt: {
            type: Date,
            default: null
        },
        hasUsedFreeTrial: {
            type: Boolean,
            default: false
        },
        lastOrderId: {
            type: String,
            default: null
        },
        lastAmountPaid: {
            type: Number,
            default: 0
        }
    }
});

shopSchema.index({ geometry: '2dsphere' });
shopSchema.index({ category: 1 });
shopSchema.index({ verified: 1 });
shopSchema.index({ owner: 1 });

const Item = require("./item.js");
const Review = require("./review.js");
const { cloudinary } = require("../cloud_con.js");

shopSchema.post("findOneAndDelete", async function (shop) {
    if (shop) {
        // Delete all items associated with the shop
        if (shop.items.length) {
            // Find items that have images to delete from Cloudinary
            const items = await Item.find({ _id: { $in: shop.items } });
            for (let item of items) {
                if (item.img && item.img.filename) {
                    await cloudinary.uploader.destroy(item.img.filename);
                }
            }
            // Delete items from DB
            await Item.deleteMany({ _id: { $in: shop.items } });
        }

        // Delete all reviews associated with the shop
        if (shop.reviews.length) {
            await Review.deleteMany({ _id: { $in: shop.reviews } });
        }

        // Note: Shop image deletion is typically handled in the controller before this or can be here too
        // but routes/shops.js already handles it for strict control.
    }
});

const Shop = mongoose.model("Shop", shopSchema);
module.exports = Shop;