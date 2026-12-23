const Joi = require('joi');
const { Shop, User } = require('../../../database/models');

const DEMO_PROTECTED_PROFILE_FIELDS = [
    'username',
    'password',
    'shop_name',
    'shop_id',
    'id',
    'email',
    'phone',
    'address',
    'plan',
    'is_demo',
    'active',
    'demo_invoices_used',
    'demo_invoice_limit',
    'brand_logo',
    'brand_color'
];

const DEMO_PROTECTED_PRODUCT_FIELDS = [
    'name',
    'description',
    'sku',
    'barcode',
    'unit',
    'hsn_sac',
    'cost_price',
    'mrp',
    'stock_quantity',
    'is_bundle',
    'bundle_items',
    'category_id',
    'tax_category',
    'tax_rate',
    'tax_pricing_mode',
    'demo_catalog_key',
    'demo_default_price',
    'shop_id',
    'remove_image',
    'image'
];

const demoPriceUpdateSchema = Joi.object({
    selling_price: Joi.number().min(0).required()
}).unknown(false);

async function resolveAuthShop(req) {
    if (!req?.user?.shop_id) return { shop: null, user: null, isDemo: false };
    const [shop, user] = await Promise.all([
        Shop.findByPk(req.user.shop_id),
        req.user.id ? User.findByPk(req.user.id, { attributes: ['id', 'username', 'role', 'is_demo', 'shop_id'] }) : null
    ]);
    const isDemo = Boolean(shop?.is_demo || user?.is_demo);
    return { shop, user, isDemo };
}

/**
 * Blocks demo accounts from calling forbidden mutation/upgrade/export endpoints.
 */
function rejectIfDemo(code = 'DEMO_RESTRICTION', message = 'This action is restricted in Demo Mode.') {
    return async (req, res, next) => {
        try {
            const { shop, isDemo } = await resolveAuthShop(req);
            if (!shop) {
                return res.status(404).json({ error: 'Shop not found' });
            }
            if (shop.active === false || shop.active === 0 || shop.active === 'false') {
                return res.status(403).json({
                    error: 'Account Suspended',
                    message: 'Access denied. Your shop is currently suspended.'
                });
            }
            if (isDemo) {
                return res.status(403).json({
                    error: message,
                    code,
                    is_demo: true
                });
            }
            req.shop = shop;
            next();
        } catch (err) {
            console.error('Demo guard error:', err);
            res.status(500).json({ error: 'Failed to verify demo account permissions' });
        }
    };
}

/**
 * Product PUT validation that preserves full schema for normal accounts
 * and restricts demo accounts strictly to updating selling_price only.
 */
function validateProductUpdateWithDemoGuard(fullProductSchema) {
    return async (req, res, next) => {
        try {
            const { shop, isDemo } = await resolveAuthShop(req);
            if (!shop) {
                return res.status(404).json({ error: 'Shop not found' });
            }
            if (shop.active === false || shop.active === 0 || shop.active === 'false') {
                return res.status(403).json({ error: 'Account Suspended' });
            }

            if (isDemo) {
                if (req.file) {
                    return res.status(403).json({
                        error: 'Demo users can only edit selling price. Product images are protected.',
                        code: 'DEMO_PROTECTED_FIELD',
                        is_demo: true
                    });
                }

                const bodyKeys = Object.keys(req.body || {});
                const nonPriceKeys = bodyKeys.filter((k) => k !== 'selling_price');
                if (nonPriceKeys.length > 0) {
                    return res.status(403).json({
                        error: `Demo users may modify selling_price only. Protected fields rejected: ${nonPriceKeys.join(', ')}`,
                        code: 'DEMO_PROTECTED_FIELD',
                        protected_fields: nonPriceKeys,
                        is_demo: true
                    });
                }

                const { error, value } = demoPriceUpdateSchema.validate(req.body || {});
                if (error) {
                    return res.status(400).json({ error: error.details[0].message });
                }
                req.body = value;
                req.isDemoRequest = true;
                req.shop = shop;
                return next();
            }

            const { error, value } = fullProductSchema.validate(req.body);
            if (error) {
                return res.status(400).json({ error: error.details[0].message });
            }
            req.body = value;
            req.isDemoRequest = false;
            req.shop = shop;
            return next();
        } catch (err) {
            console.error('Product update guard error:', err);
            return res.status(500).json({ error: 'Failed to validate product update' });
        }
    };
}

module.exports = {
    DEMO_PROTECTED_PROFILE_FIELDS,
    DEMO_PROTECTED_PRODUCT_FIELDS,
    demoPriceUpdateSchema,
    resolveAuthShop,
    rejectIfDemo,
    validateProductUpdateWithDemoGuard
};
