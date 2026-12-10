const ScratchCard = require('../data/scratchCard');
const ScratchCardCampaign = require('../data/scratchCardCampaign');
const ShopCoinBalance = require('../data/shopCoinBalance');
const CoinTransaction = require('../data/coinTransaction');

/**
 * Atomically expires overdue scratch cards and overdue CREDIT_SCRATCH coin batches.
 * Safe to run concurrently from both cron jobs and live API requests (lookup/billing/wallet).
 */
async function expireOverdueRewards(scope = {}) {
    const now = new Date();
    const cleanPhone = scope.customerPhone
        ? String(scope.customerPhone).trim().replace(/\D/g, '').slice(-10)
        : null;

    // 1. Mark overdue UNSCRATCHED cards as EXPIRED
    const cardFilter = { status: 'UNSCRATCHED', cardExpiresAt: { $lte: now } };
    if (scope.shopId) cardFilter.shop = scope.shopId;
    if (scope.customerId && cleanPhone) {
        cardFilter.$or = [{ customer: scope.customerId }, { customerPhone: cleanPhone }];
    } else if (scope.customerId) {
        cardFilter.customer = scope.customerId;
    } else if (cleanPhone) {
        cardFilter.customerPhone = cleanPhone;
    }

    await ScratchCard.updateMany(cardFilter, { $set: { status: 'EXPIRED' } });

    // 2. Find candidate overdue CREDIT_SCRATCH coin batches
    const batchFilter = {
        type: 'CREDIT_SCRATCH',
        isExpired: false,
        remainingCoins: { $gt: 0 },
        expiresAt: { $lte: now }
    };
    if (scope.shopId) batchFilter.shop = scope.shopId;
    if (scope.customerId && cleanPhone) {
        batchFilter.$or = [{ customer: scope.customerId }, { customerPhone: cleanPhone }];
    } else if (scope.customerId) {
        batchFilter.customer = scope.customerId;
    } else if (cleanPhone) {
        batchFilter.customerPhone = cleanPhone;
    }

    const candidates = await CoinTransaction.find(batchFilter).select('_id').lean();
    let expiredCount = 0;

    for (const candidate of candidates) {
        // Atomic claim so two concurrent callers cannot expire the same batch twice
        const claimed = await CoinTransaction.findOneAndUpdate(
            {
                _id: candidate._id,
                isExpired: false,
                remainingCoins: { $gt: 0 },
                expiresAt: { $lte: now }
            },
            {
                $set: {
                    isExpired: true,
                    remainingCoins: 0
                }
            },
            { new: false }
        );

        if (!claimed || !claimed.remainingCoins || claimed.remainingCoins <= 0) {
            continue;
        }

        const coinsToExpire = claimed.remainingCoins;
        expiredCount += 1;

        // Deduct from ShopCoinBalance, clamped at 0 so activeCoins never turns negative
        const balanceQuery = claimed.customer
            ? {
                  shop: claimed.shop,
                  $or: [
                      { customer: claimed.customer },
                      ...(claimed.customerPhone ? [{ customerPhone: claimed.customerPhone }] : [])
                  ]
              }
            : { customerPhone: claimed.customerPhone, shop: claimed.shop };

        const balance = await ShopCoinBalance.findOne(balanceQuery);
        if (balance) {
            const actualDeducted = Math.min(balance.activeCoins || 0, coinsToExpire);
            balance.activeCoins = Math.max(0, (balance.activeCoins || 0) - coinsToExpire);
            balance.totalExpired = (balance.totalExpired || 0) + coinsToExpire;
            balance.lastUpdated = now;
            await balance.save();
            // Avoid unused variable warning; actualDeducted kept for clarity if logged later
            void actualDeducted;
        }

        // Log EXPIRED ledger record
        await CoinTransaction.create({
            customer: claimed.customer || null,
            customerPhone: claimed.customerPhone,
            shop: claimed.shop,
            type: 'EXPIRED',
            coins: coinsToExpire,
            remainingCoins: 0,
            coinName: claimed.coinName,
            scratchCard: claimed.scratchCard || null,
            description: `${coinsToExpire} ${claimed.coinName || 'coins'} expired after validity period`,
            expiresAt: claimed.expiresAt,
            isExpired: true
        });

        await ScratchCardCampaign.updateOne(
            { shop: claimed.shop },
            { $inc: { totalCoinsExpired: coinsToExpire } }
        );
    }

    return { expiredCount };
}

/**
 * Links any pre-registration ScratchCards and CoinTransactions by 10-digit phone number
 * to a newly registered or logged-in Customer._id.
 */
async function linkPendingRewardsToCustomer(customerId, phone) {
    if (!customerId || !phone) return;
    const cleanPhone = String(phone).trim().replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) return;

    await Promise.all([
        ScratchCard.updateMany(
            { customerPhone: cleanPhone, $or: [{ customer: null }, { customer: { $exists: false } }] },
            { $set: { customer: customerId } }
        ),
        CoinTransaction.updateMany(
            { customerPhone: cleanPhone, $or: [{ customer: null }, { customer: { $exists: false } }] },
            { $set: { customer: customerId } }
        )
    ]);
}

module.exports = {
    expireOverdueRewards,
    linkPendingRewardsToCustomer
};
