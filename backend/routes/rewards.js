const express = require("express");
const router = express.Router();
const jwt = require("jsonwebtoken");
const ScratchCard = require("../data/scratchCard");
const ScratchCardCampaign = require("../data/scratchCardCampaign");
const ShopCoinBalance = require("../data/shopCoinBalance");
const CoinTransaction = require("../data/coinTransaction");
const Shop = require("../data/shops");
const Customer = require("../data/customers");
const { expireOverdueRewards, linkPendingRewardsToCustomer } = require("../utils/rewardExpiry");

// Middleware to authenticate customer (supports Bearer JWT or Session)
const authenticateCustomer = async (req, res, next) => {
    let token = null;
    if (req.headers.authorization && req.headers.authorization.startsWith("Bearer ")) {
        token = req.headers.authorization.split(" ")[1];
    } else if (req.cookies && req.cookies.pasr_token) {
        token = req.cookies.pasr_token;
    }

    if (token) {
        try {
            const decoded = jwt.verify(token, process.env.SECRET || "fallback_secret_for_dev");
            const customer = await Customer.findById(decoded.id);
            if (customer) {
                req.user = customer;
                return next();
            }
        } catch (e) {
            // Check if fallback raw user ID was passed
            if (token.length === 24) {
                const customer = await Customer.findById(token);
                if (customer) {
                    req.user = customer;
                    return next();
                }
            }
        }
    }

    if (req.isAuthenticated && req.isAuthenticated() && req.user) {
        return next();
    }

    return res.status(401).json({ success: false, message: "Authentication required to access rewards" });
};

// GET /api/rewards/my-cards - Get all customer scratch cards
router.get("/my-cards", authenticateCustomer, async (req, res) => {
    try {
        const customerId = req.user._id;
        const customerPhone = String(req.user.username || '').trim().replace(/\D/g, '').slice(-10);

        await linkPendingRewardsToCustomer(customerId, customerPhone);
        await expireOverdueRewards({ customerId, customerPhone });

        const now = new Date();

        // Find cards matching customerId or customerPhone
        const cards = await ScratchCard.find({
            $or: [
                { customer: customerId },
                { customerPhone: customerPhone }
            ]
        })
        .populate('shop', 'shopName location shopImage category')
        .sort({ createdAt: -1 })
        .lean();

        // Categorize cards
        const unscratched = [];
        const scratched = [];
        const expired = [];

        for (let card of cards) {
            if (card.status === 'UNSCRATCHED') {
                if (new Date(card.cardExpiresAt) < now) {
                    // Mark as expired in DB asynchronously
                    ScratchCard.updateOne({ _id: card._id }, { $set: { status: 'EXPIRED' } }).exec();
                    card.status = 'EXPIRED';
                    expired.push(card);
                } else {
                    unscratched.push(card);
                }
            } else if (card.status === 'SCRATCHED') {
                scratched.push(card);
            } else {
                expired.push(card);
            }
        }

        res.json({
            success: true,
            counts: {
                unscratched: unscratched.length,
                scratched: scratched.length,
                expired: expired.length
            },
            unscratched,
            scratched,
            expired
        });
    } catch (error) {
        console.error("Error fetching scratch cards:", error);
        res.status(500).json({ success: false, message: "Failed to fetch scratch cards" });
    }
});

// POST /api/rewards/scratch-cards/:id/reveal - Scratch and claim rewards
router.post("/scratch-cards/:id/reveal", authenticateCustomer, async (req, res) => {
    try {
        const cardIdentifier = req.params.id;
        const customerId = req.user._id;
        const customerPhone = String(req.user.username || '').trim().replace(/\D/g, '').slice(-10);

        // Find by _id or cardId
        const query = {
            $or: [
                { cardId: cardIdentifier },
                ...(cardIdentifier.length === 24 ? [{ _id: cardIdentifier }] : [])
            ]
        };

        const card = await ScratchCard.findOne(query).populate('shop', 'shopName shopImage customCoinName');
        if (!card) {
            return res.status(404).json({ success: false, message: "Scratch card not found" });
        }

        // Verify ownership
        const isOwner = (card.customer && card.customer.toString() === customerId.toString()) || 
                        (card.customerPhone && card.customerPhone === customerPhone);
        if (!isOwner) {
            return res.status(403).json({ success: false, message: "Unauthorized to reveal this scratch card" });
        }

        if (card.status === 'SCRATCHED') {
            return res.json({
                success: true,
                alreadyScratched: true,
                rewardCoins: card.rewardCoins,
                isBetterLuckNextTime: card.isBetterLuckNextTime,
                coinName: card.coinName,
                scratchedAt: card.scratchedAt,
                coinExpiresAt: card.coinExpiresAt
            });
        }

        const now = new Date();
        if (new Date(card.cardExpiresAt) < now) {
            await ScratchCard.updateOne(
                { _id: card._id, status: 'UNSCRATCHED' },
                { $set: { status: 'EXPIRED' } }
            );
            return res.status(400).json({ success: false, message: "This scratch card has expired." });
        }

        const coinExpiryDays = card.coinExpiryDays || 30;
        const coinExpiresAt = new Date(now.getTime() + coinExpiryDays * 24 * 60 * 60 * 1000);

        // Atomic transition UNSCRATCHED -> SCRATCHED so concurrent requests never double-credit
        const updatedCard = await ScratchCard.findOneAndUpdate(
            {
                _id: card._id,
                status: 'UNSCRATCHED',
                cardExpiresAt: { $gte: now }
            },
            {
                $set: {
                    status: 'SCRATCHED',
                    scratchedAt: now,
                    customer: customerId,
                    coinExpiresAt: coinExpiresAt
                }
            },
            { new: true }
        );

        if (!updatedCard) {
            const latest = await ScratchCard.findById(card._id).lean();
            if (latest && latest.status === 'SCRATCHED') {
                return res.json({
                    success: true,
                    alreadyScratched: true,
                    rewardCoins: latest.rewardCoins,
                    isBetterLuckNextTime: latest.isBetterLuckNextTime,
                    coinName: latest.coinName,
                    shopName: card.shop ? card.shop.shopName : '',
                    scratchedAt: latest.scratchedAt,
                    coinExpiresAt: latest.coinExpiresAt,
                    coinExpiryDays: latest.coinExpiryDays || coinExpiryDays,
                    rupeeEquivalent: ((latest.rewardCoins || 0) / 100).toFixed(2)
                });
            }
            return res.status(400).json({ success: false, message: "This scratch card is no longer valid or has expired." });
        }

        let creditedCoins = 0;
        if (!updatedCard.isBetterLuckNextTime && updatedCard.rewardCoins > 0) {
            creditedCoins = updatedCard.rewardCoins;

            // 1. Update ShopCoinBalance
            await ShopCoinBalance.findOneAndUpdate(
                { customer: customerId, shop: card.shop._id },
                {
                    $setOnInsert: {
                        customerPhone: customerPhone,
                        coinName: updatedCard.coinName || (card.shop.customCoinName || `${card.shop.shopName} Coins`)
                    },
                    $inc: {
                        activeCoins: creditedCoins,
                        totalEarned: creditedCoins
                    },
                    $set: { lastUpdated: now }
                },
                { upsert: true, new: true }
            );

            // 2. Create CoinTransaction batch (FIFO tracking)
            await CoinTransaction.create({
                customer: customerId,
                customerPhone: customerPhone,
                shop: card.shop._id,
                type: 'CREDIT_SCRATCH',
                coins: creditedCoins,
                remainingCoins: creditedCoins,
                coinName: updatedCard.coinName,
                scratchCard: updatedCard._id,
                description: `Reward won from scratch card (${updatedCard.billNumber ? 'Bill ' + updatedCard.billNumber : updatedCard.cardId})`,
                expiresAt: coinExpiresAt,
                isExpired: false
            });

            // 3. Increment campaign stats
            await ScratchCardCampaign.updateOne(
                { shop: card.shop._id },
                {
                    $inc: {
                        totalCardsScratched: 1,
                        totalCoinsIssued: creditedCoins
                    }
                }
            );
        } else {
            // Better luck next time
            await ScratchCardCampaign.updateOne(
                { shop: card.shop._id },
                { $inc: { totalCardsScratched: 1 } }
            );
        }

        res.json({
            success: true,
            rewardCoins: creditedCoins,
            isBetterLuckNextTime: updatedCard.isBetterLuckNextTime,
            coinName: updatedCard.coinName,
            shopName: card.shop ? card.shop.shopName : '',
            scratchedAt: updatedCard.scratchedAt,
            coinExpiresAt: updatedCard.coinExpiresAt,
            coinExpiryDays: updatedCard.coinExpiryDays || coinExpiryDays,
            rupeeEquivalent: (creditedCoins / 100).toFixed(2)
        });

    } catch (error) {
        console.error("Error revealing scratch card:", error);
        res.status(500).json({ success: false, message: "Failed to reveal scratch card" });
    }
});

// GET /api/rewards/wallet - Customer's shop-wise coin balances & ledger
router.get("/wallet", authenticateCustomer, async (req, res) => {
    try {
        const customerId = req.user._id;
        const customerPhone = String(req.user.username || '').trim().replace(/\D/g, '').slice(-10);

        await linkPendingRewardsToCustomer(customerId, customerPhone);
        await expireOverdueRewards({ customerId, customerPhone });

        const now = new Date();
        const sevenDaysLater = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

        // Fetch balances across all shops
        const balances = await ShopCoinBalance.find({
            $or: [
                { customer: customerId },
                { customerPhone: customerPhone }
            ]
        })
        .populate('shop', 'shopName location shopImage category verified isVerified')
        .lean();

        // Calculate active unexpired batches & expiring soon for each shop
        const shopBalances = await Promise.all(balances.map(async (b) => {
            const activeBatches = await CoinTransaction.find({
                $or: [
                    { customer: customerId },
                    { customerPhone: customerPhone }
                ],
                shop: b.shop ? b.shop._id : b.shop,
                type: 'CREDIT_SCRATCH',
                isExpired: false,
                remainingCoins: { $gt: 0 },
                expiresAt: { $gt: now }
            }).select('remainingCoins expiresAt').sort({ expiresAt: 1 }).lean();

            const expiringCoins = activeBatches
                .filter(batch => new Date(batch.expiresAt) <= sevenDaysLater)
                .reduce((acc, batch) => acc + batch.remainingCoins, 0);

            return {
                shopId: b.shop ? b.shop._id : b.shop,
                shopName: b.shop ? b.shop.shopName : 'Shop',
                shopImage: b.shop && b.shop.shopImage && b.shop.shopImage.length > 0 ? b.shop.shopImage[0].url : '',
                shopLocation: b.shop ? b.shop.location : '',
                coinName: b.coinName || (b.shop ? `${b.shop.shopName} Coins` : 'Coins'),
                activeCoins: b.activeCoins || 0,
                rupeeValue: ((b.activeCoins || 0) / 100).toFixed(2),
                totalEarned: b.totalEarned || 0,
                totalRedeemed: b.totalRedeemed || 0,
                expiringCoinsNext7Days: expiringCoins,
                nearestExpiry: activeBatches.length > 0 ? activeBatches[0].expiresAt : null
            };
        }));

        // Recent transactions
        const recentTransactions = await CoinTransaction.find({
            $or: [
                { customer: customerId },
                { customerPhone: customerPhone }
            ]
        })
        .populate('shop', 'shopName shopImage')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();

        const formattedTransactions = recentTransactions.map(tx => ({
            id: tx._id,
            type: tx.type,
            coins: tx.coins,
            rupeeValue: (tx.coins / 100).toFixed(2),
            coinName: tx.coinName,
            shopId: tx.shop ? String(tx.shop._id) : null,
            shopName: tx.shop ? tx.shop.shopName : 'Shop',
            description: tx.description,
            expiresAt: tx.expiresAt,
            createdAt: tx.createdAt
        }));

        res.json({
            success: true,
            totalShopWallets: shopBalances.length,
            shopBalances,
            recentTransactions: formattedTransactions
        });
    } catch (error) {
        console.error("Error fetching rewards wallet:", error);
        res.status(500).json({ success: false, message: "Failed to fetch rewards wallet" });
    }
});

module.exports = router;
