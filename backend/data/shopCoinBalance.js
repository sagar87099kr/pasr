const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const shopCoinBalanceSchema = new Schema({
    customer: {
        type: Schema.Types.ObjectId,
        ref: "Customer",
        required: true,
        index: true
    },
    customerPhone: {
        type: String,
        required: true,
        index: true
    },
    shop: {
        type: Schema.Types.ObjectId,
        ref: "Shop",
        required: true,
        index: true
    },
    coinName: {
        type: String,
        default: "Coins"
    },
    activeCoins: {
        type: Number,
        default: 0,
        min: 0
    },
    totalEarned: {
        type: Number,
        default: 0
    },
    totalRedeemed: {
        type: Number,
        default: 0
    },
    totalExpired: {
        type: Number,
        default: 0
    },
    lastUpdated: {
        type: Date,
        default: Date.now
    }
}, { timestamps: true });

shopCoinBalanceSchema.index({ customer: 1, shop: 1 }, { unique: true });
shopCoinBalanceSchema.index({ customerPhone: 1, shop: 1 });

module.exports = mongoose.model("ShopCoinBalance", shopCoinBalanceSchema);
