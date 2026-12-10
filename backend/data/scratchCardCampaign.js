const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const rewardTierSchema = new Schema({
    tierName: { type: String, default: "" },
    minCoins: { type: Number, required: true, min: 0 },
    maxCoins: { type: Number, required: true, min: 0 },
    probability: { type: Number, required: true, min: 0, max: 100 }, // percentage 0-100
    isBetterLuck: { type: Boolean, default: false }
}, { _id: false });

const rupeeRewardSlabSchema = new Schema({
    label: { type: String, default: "Standard Purchase Reward" },
    minPurchaseAmount: { type: Number, required: true, min: 1, default: 100 },
    minRewardRupees: { type: Number, required: true, min: 1, default: 1 },
    maxRewardRupees: { type: Number, required: true, min: 1, default: 10 },
    validityDays: { type: Number, required: true, min: 1, default: 7 }
}, { _id: false });

const scratchCardCampaignSchema = new Schema({
    shop: {
        type: Schema.Types.ObjectId,
        ref: "Shop",
        required: true,
        unique: true,
        index: true
    },
    isActive: {
        type: Boolean,
        default: true
    },
    coinName: {
        type: String,
        trim: true,
        default: "" // Dynamic fallback: shop.customCoinName or `${shop.shopName} Coins`
    },
    minBillAmount: {
        type: Number,
        required: true,
        min: 1,
        default: 100
    },
    rewardType: {
        type: String,
        enum: ['RUPEE_SLABS', 'FIXED', 'RANDOM'],
        default: 'RUPEE_SLABS'
    },
    rupeeRewardSlabs: {
        type: [rupeeRewardSlabSchema],
        default: [
            { label: "Standard Reward", minPurchaseAmount: 100, minRewardRupees: 1, maxRewardRupees: 10, validityDays: 7 }
        ]
    },
    fixedCoins: {
        type: Number,
        default: 500 // 500 coins = ₹5.00
    },
    rewardTiers: {
        type: [rewardTierSchema],
        default: [
            { tierName: "Standard", minCoins: 100, maxCoins: 500, probability: 60, isBetterLuck: false },
            { tierName: "Super Reward", minCoins: 500, maxCoins: 1500, probability: 25, isBetterLuck: false },
            { tierName: "Mega Reward", minCoins: 1500, maxCoins: 3000, probability: 10, isBetterLuck: false },
            { tierName: "Try Again", minCoins: 0, maxCoins: 0, probability: 5, isBetterLuck: true }
        ]
    },
    cardValidityDays: {
        type: Number,
        default: 7, // Days to scratch card before expiring
        min: 1
    },
    coinExpiryDays: {
        type: Number,
        default: 30, // Days after scratching before coins expire
        min: 1
    },
    totalCardsIssued: {
        type: Number,
        default: 0
    },
    totalCardsScratched: {
        type: Number,
        default: 0
    },
    totalCoinsIssued: {
        type: Number,
        default: 0
    },
    totalCoinsRedeemed: {
        type: Number,
        default: 0
    },
    totalCoinsExpired: {
        type: Number,
        default: 0
    }
}, { timestamps: true });

module.exports = mongoose.model("ScratchCardCampaign", scratchCardCampaignSchema);
