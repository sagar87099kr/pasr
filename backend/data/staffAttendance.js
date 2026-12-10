const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const StaffAttendanceSchema = new Schema(
    {
        shop: {
            type: Schema.Types.ObjectId,
            ref: "Shop",
            required: true,
            index: true
        },
        staff: {
            type: Schema.Types.ObjectId,
            ref: "ShopStaff",
            required: true,
            index: true
        },
        dateKey: {
            type: String, // YYYY-MM-DD in IST
            required: true,
            index: true
        },
        status: {
            type: String,
            enum: ["PRESENT", "LATE", "HALF_DAY", "ABSENT"],
            default: "PRESENT"
        },
        checkInAt: {
            type: Date,
            default: null
        },
        checkOutAt: {
            type: Date,
            default: null
        },
        expectedStartTime: {
            type: String,
            default: "09:00"
        },
        lateMinutes: {
            type: Number,
            default: 0
        },
        // Automatic time difference (markedAt - checkInAt) in minutes when attendance is marked
        deductedFromNowMinutes: {
            type: Number,
            default: 0
        },
        workedMinutes: {
            type: Number,
            default: 0
        },
        markedAt: {
            type: Date,
            default: Date.now
        },
        notes: {
            type: String,
            default: ""
        }
    },
    { timestamps: true }
);

StaffAttendanceSchema.index({ shop: 1, staff: 1, dateKey: 1 }, { unique: true });

module.exports = mongoose.model("StaffAttendance", StaffAttendanceSchema);
