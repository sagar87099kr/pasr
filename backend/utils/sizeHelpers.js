const Item = require("../data/item");

const SIZE_ENABLED_CATEGORIES = ["Footwear", "Fashion"];

function isSizeEnabledCategory(category) {
    const clean = String(category || "").trim().toLowerCase();
    return SIZE_ENABLED_CATEGORIES.some((c) => c.toLowerCase() === clean);
}

/**
 * Normalizes sizeStock + sizes + total quantity for Footwear & Fashion items.
 * Non-size-enabled shop categories ignore size arrays and use fallbackStock directly.
 */
function normalizeSizeInventory({ shopCategory, sizeStock, sizes, fallbackStock }) {
    if (!isSizeEnabledCategory(shopCategory)) {
        const qty = Math.max(0, Math.floor(Number(fallbackStock ?? 0) || 0));
        return {
            hasSizeStock: false,
            sizeStock: [],
            sizes: [],
            totalQuantity: qty
        };
    }

    if (Array.isArray(sizeStock) && sizeStock.length > 0) {
        const deduped = new Map();
        for (const raw of sizeStock) {
            if (!raw) continue;
            const sizeLabel = String(raw.size ?? raw.label ?? "").trim();
            if (!sizeLabel) continue;
            const rawQty = Number(raw.stock ?? raw.quantity ?? 0);
            const qty = Number.isFinite(rawQty) ? Math.max(0, Math.floor(rawQty)) : 0;
            if (deduped.has(sizeLabel)) {
                deduped.set(sizeLabel, deduped.get(sizeLabel) + qty);
            } else {
                deduped.set(sizeLabel, qty);
            }
        }

        const normalizedSizeStock = Array.from(deduped.entries()).map(([size, stock]) => ({ size, stock }));
        const totalQuantity = normalizedSizeStock.reduce((acc, entry) => acc + entry.stock, 0);
        const availableSizes = normalizedSizeStock.filter((entry) => entry.stock > 0).map((entry) => entry.size);

        return {
            hasSizeStock: true,
            sizeStock: normalizedSizeStock,
            sizes: availableSizes,
            totalQuantity
        };
    }

    // Legacy fallback if only sizes strings array or flat stock was supplied
    const qty = Math.max(0, Math.floor(Number(fallbackStock ?? 0) || 0));
    const cleanSizes = Array.isArray(sizes)
        ? [...new Set(sizes.map((s) => String(s || "").trim()).filter(Boolean))]
        : [];

    return {
        hasSizeStock: Array.isArray(sizeStock), // explicit empty array clears sizeStock
        sizeStock: [],
        sizes: cleanSizes,
        totalQuantity: qty
    };
}

async function syncSizesFieldFromDoc(doc) {
    if (!doc || !Array.isArray(doc.sizeStock) || doc.sizeStock.length === 0) return;
    const activeSizes = doc.sizeStock.filter((s) => Number(s.stock) > 0).map((s) => s.size);
    await Item.updateOne({ _id: doc._id }, { $set: { sizes: activeSizes } });
}

/**
 * Atomically decrements item inventory (both per-size stock when sizeStock exists and total quantity).
 * Returns { ok: true } or { ok: false, message: string }.
 */
async function decrementItemInventory({ itemId, qty, selectedSize = "", name = "Product" }) {
    const cleanQty = Math.max(1, Math.floor(Number(qty) || 1));
    const cleanSize = String(selectedSize || "").trim();

    const dbItem = await Item.findById(itemId).select("quantity sizeStock sizes name").lean();
    if (!dbItem) {
        return { ok: false, message: `${name} is no longer available.` };
    }

    const itemLabel = name || dbItem.name || "Product";
    const hasTrackedSizes = Array.isArray(dbItem.sizeStock) && dbItem.sizeStock.length > 0;

    if (hasTrackedSizes) {
        if (!cleanSize) {
            return { ok: false, message: `Please select a size for ${itemLabel}.` };
        }
        const sizeEntry = dbItem.sizeStock.find((s) => s.size === cleanSize);
        if (!sizeEntry) {
            return { ok: false, message: `Size "${cleanSize}" is not available for ${itemLabel}.` };
        }
        const updatedDoc = await Item.findOneAndUpdate(
            {
                _id: itemId,
                quantity: { $gte: cleanQty },
                sizeStock: { $elemMatch: { size: cleanSize, stock: { $gte: cleanQty } } }
            },
            {
                $inc: { quantity: -cleanQty, "sizeStock.$.stock": -cleanQty }
            },
            { new: true }
        );
        if (!updatedDoc) {
            return {
                ok: false,
                message: `Sorry, ${itemLabel} (Size ${cleanSize}) is out of stock or has insufficient quantity.`
            };
        }
        await syncSizesFieldFromDoc(updatedDoc);
        return { ok: true, usedSizeStock: true };
    }

    const updatedDoc = await Item.findOneAndUpdate(
        { _id: itemId, quantity: { $gte: cleanQty } },
        { $inc: { quantity: -cleanQty } },
        { new: true }
    );
    if (!updatedDoc) {
        return {
            ok: false,
            message: `Sorry, ${itemLabel} is out of stock or has insufficient quantity available.`
        };
    }
    return { ok: true, usedSizeStock: false };
}

/**
 * Reverts/restores previously decremented inventory (used on checkout rollback and order cancellation).
 */
async function revertInventoryUpdates(updates = []) {
    for (const entry of updates) {
        const id = entry.id || entry.itemId;
        const qty = Math.max(0, Math.floor(Number(entry.qty ?? entry.quantity ?? 0)));
        const cleanSize = String(entry.selectedSize || "").trim();
        if (!id || qty <= 0) continue;

        if (cleanSize) {
            const updatedDoc = await Item.findOneAndUpdate(
                {
                    _id: id,
                    "sizeStock.size": cleanSize
                },
                {
                    $inc: { quantity: qty, "sizeStock.$.stock": qty }
                },
                { new: true }
            );
            if (updatedDoc) {
                await syncSizesFieldFromDoc(updatedDoc);
                continue;
            }
        }

        await Item.updateOne({ _id: id }, { $inc: { quantity: qty } });
    }
}

module.exports = {
    SIZE_ENABLED_CATEGORIES,
    isSizeEnabledCategory,
    normalizeSizeInventory,
    decrementItemInventory,
    revertInventoryUpdates
};
