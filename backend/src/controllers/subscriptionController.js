const { Shop } = require('../../../database/models');
const { getPlanLimits, PLAN_LIMITS } = require('../middleware/planMiddleware');
const { getDemoUsageSummary } = require('../services/demoService');

const getSubscription = async (req, res) => {
    try {
        const shop = await Shop.findByPk(req.user.shop_id);
        if (!shop) {
            return res.status(404).json({ error: 'Shop not found' });
        }

        res.json({
            plan: shop.plan,
            is_demo: Boolean(shop.is_demo),
            demo_usage: getDemoUsageSummary(shop),
            limits: getPlanLimits(shop.plan),
            allPlans: {
                free: { price: 0, limits: PLAN_LIMITS.free },
                gold: { price: 499, limits: PLAN_LIMITS.gold },
                premium: { price: 999, limits: PLAN_LIMITS.premium },
            }
        });
    } catch (error) {
        console.error('Get subscription error:', error);
        res.status(500).json({ error: 'Failed to fetch subscription' });
    }
};

const upgradePlan = async (req, res) => {
    try {
        const { plan } = req.body;

        if (!['free', 'gold', 'premium'].includes(plan)) {
            return res.status(400).json({ error: 'Invalid plan. Must be free, gold, or premium.' });
        }

        const shop = await Shop.findByPk(req.user.shop_id);
        if (!shop) {
            return res.status(404).json({ error: 'Shop not found' });
        }

        if (shop.is_demo) {
            return res.status(403).json({
                error: 'Demo accounts cannot be upgraded. Please register your own store account to subscribe to Gold or Premium.',
                code: 'DEMO_UPGRADE_FORBIDDEN',
                is_demo: true
            });
        }

        // Restrict direct upgrades for Indian shops to prevent payment bypass
        if (shop.country === 'IN' || shop.currency === 'INR') {
            return res.status(403).json({ error: 'Direct upgrade is disabled for Indian accounts. Please use the Razorpay payment gateway.' });
        }

        shop.plan = plan;
        await shop.save();

        res.json({
            message: `Plan updated to ${plan.charAt(0).toUpperCase() + plan.slice(1)} successfully!`,
            plan: shop.plan,
            limits: getPlanLimits(shop.plan)
        });
    } catch (error) {
        console.error('Upgrade plan error:', error);
        res.status(500).json({ error: 'Failed to upgrade plan' });
    }
};

module.exports = { getSubscription, upgradePlan };
