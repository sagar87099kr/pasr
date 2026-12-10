const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const ShopStaffSchema = new Schema(
    {
        shop: {
            type: Schema.Types.ObjectId,
            ref: "Shop",
            required: true,
            index: true
        },
        name: {
            type: String,
            required: true,
            trim: true
        },
        phone: {
            type: String,
            default: "",
            trim: true
        },
        role: {
            type: String,
            default: "Staff",
            trim: true
        },
        expectedShiftStart: {
            type: String,
            default: "09:00",
            trim: true
        },
        // Placeholder role access flags (to be enforced once staff login flow is finalized)
        accessPermissions: {
            billing: { type: Boolean, default: false },
            orders: { type: Boolean, default: false },
            products: { type: Boolean, default: false },
            customers: { type: Boolean, default: false },
            attendance: { type: Boolean, default: false }
        },
        isActive: {
            type: Boolean,
            default: true
        }
    },
    { timestamps: true }
);

module.exports = mongoose.model("ShopStaff", ShopStaffSchema);
