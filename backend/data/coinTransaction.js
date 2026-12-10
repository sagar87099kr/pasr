const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const coinTransactionSchema = new Schema({
    customer: {
        type: Schema.Types.ObjectId,
        ref: "Customer",
        required: false,
        default: null,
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
    type: {
        type: String,
        enum: ['CREDIT_SCRATCH', 'DEBIT_REDEMPTION', 'EXPIRED', 'REVERSAL'],
        required: true,
        index: true
    },
    coins: {
        type: Number,
        required: true
    },
    // For CREDIT_SCRATCH batches: remaining unspent coins for FIFO redemption
    remainingCoins: {
        type: Number,
        default: 0,
        min: 0
    },
    coinName: {
        type: String,
        default: "Coins"
    },
    scratchCard: {
        type: Schema.Types.ObjectId,
        ref: "ScratchCard",
        default: null
    },
    order: {
        type: Schema.Types.ObjectId,
        ref: "Order",
        default: null
    },
    description: {
        type: String,
        default: ""
    },
    expiresAt: {
        type: Date,
        default: null,
        index: true
    },
    isExpired: {
        type: Boolean,
        default: false,
        index: true
    }
}, { timestamps: true });

coinTransactionSchema.index({ customer: 1, shop: 1, type: 1, isExpired: 1, expiresAt: 1 });

module.exports = mongoose.model("CoinTransaction", coinTransactionSchema);
