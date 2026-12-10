const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const scratchCardSchema = new Schema({
    cardId: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    shop: {
        type: Schema.Types.ObjectId,
        ref: "Shop",
        required: true,
        index: true
    },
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
    order: {
        type: Schema.Types.ObjectId,
        ref: "Order",
        required: true,
        unique: true // Guarantees 1 scratch card per bill
    },
    billNumber: {
        type: String,
        default: ""
    },
    billAmount: {
        type: Number,
        required: true
    },
    coinName: {
        type: String,
        default: "Coins"
    },
    rewardCoins: {
        type: Number,
        required: true,
        default: 0
    },
    isBetterLuckNextTime: {
        type: Boolean,
        default: false
    },
    status: {
        type: String,
        enum: ['UNSCRATCHED', 'SCRATCHED', 'EXPIRED'],
        default: 'UNSCRATCHED',
        index: true
    },
    cardExpiresAt: {
        type: Date,
        required: true,
        index: true
    },
    scratchedAt: {
        type: Date,
        default: null
    },
    coinExpiryDays: {
        type: Number,
        default: 30
    },
    coinExpiresAt: {
        type: Date,
        default: null
    }
}, { timestamps: true });

scratchCardSchema.index({ customer: 1, status: 1 });
scratchCardSchema.index({ shop: 1, createdAt: -1 });

module.exports = mongoose.model("ScratchCard", scratchCardSchema);
