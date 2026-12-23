const { sequelize } = require('../../../database/database');
const { Shop, Product, Category } = require('../../../database/models');
const { Op } = require('sequelize');
const {
    DEMO_INVOICE_LIFETIME_LIMIT,
    DEMO_PRODUCTS,
    DEMO_PRODUCT_KEYS,
    getDemoCountryDefaults,
    getDemoProductTaxForCountry
} = require('../config/demoCatalog');

const toBooleanFlag = (val) => val === true || val === 'true';

/**
 * Computes consistent demo allowance metadata for API responses.
 */
function getDemoUsageSummary(shop) {
    if (!shop || !shop.is_demo) return null;
    const limit = Math.max(1, parseInt(shop.demo_invoice_limit || DEMO_INVOICE_LIFETIME_LIMIT, 10) || DEMO_INVOICE_LIFETIME_LIMIT);
    const used = Math.max(0, parseInt(shop.demo_invoices_used || 0, 10) || 0);
    const remaining = Math.max(0, limit - used);
    return {
        is_demo: true,
        used,
        limit,
        remaining,
        limit_reached: remaining <= 0
    };
}

/**
 * Idempotently provisions or synchronizes the 7 owner-controlled demo products
 * for a demo shop without generating duplicates or erasing permitted selling-price edits
 * (unless resetPrices=true or owner changed configured default selling_price).
 *
 * Non-catalogue historical products (e.g., pre-existing rows) are NEVER deleted automatically here.
 */
async function provisionDemoCatalog(shopId, { resetPrices = false, country = null, transaction = null } = {}) {
    const run = async (t) => {
        const shop = await Shop.findByPk(shopId, { lock: t.LOCK.UPDATE, transaction: t });
        if (!shop) {
            throw new Error('Demo shop not found');
        }

        const effectiveCountry = String(country || shop.country || 'AE').toUpperCase();

        // 1. Idempotently ensure categories required by the 7 demo products exist
        const categoryNames = Array.from(new Set(DEMO_PRODUCTS.map((p) => p.category_name).filter(Boolean)));
        const existingCategories = await Category.findAll({
            where: { shop_id: shopId, name: { [Op.in]: categoryNames } },
            transaction: t
        });
        const catByName = new Map(existingCategories.map((c) => [c.name, c.id]));

        for (const catName of categoryNames) {
            if (!catByName.has(catName)) {
                const createdCat = await Category.create({ shop_id: shopId, name: catName }, { transaction: t });
                catByName.set(catName, createdCat.id);
            }
        }

        // 2. Load existing products for shop
        const existingProducts = await Product.findAll({
            where: { shop_id: shopId },
            transaction: t
        });
        const existingByKey = new Map();
        const nonCatalogProducts = [];

        for (const p of existingProducts) {
            if (p.demo_catalog_key && DEMO_PRODUCT_KEYS.includes(p.demo_catalog_key) && !existingByKey.has(p.demo_catalog_key)) {
                existingByKey.set(p.demo_catalog_key, p);
            } else {
                nonCatalogProducts.push(p);
            }
        }

        const activeProducts = [];

        // 3. Upsert strictly the 7 predefined products by (shop_id, demo_catalog_key)
        for (const cfg of DEMO_PRODUCTS) {
            const regTax = getDemoProductTaxForCountry(cfg, effectiveCountry);
            const categoryId = catByName.get(cfg.category_name) || null;
            const configPrice = parseFloat(cfg.selling_price);
            const existing = existingByKey.get(cfg.demo_catalog_key);

            if (existing) {
                const storedDefault = existing.demo_default_price !== null && existing.demo_default_price !== undefined
                    ? parseFloat(existing.demo_default_price)
                    : null;
                const ownerChangedDefaultPrice = storedDefault === null || Math.abs(configPrice - storedDefault) > 0.0001;

                const updates = {
                    name: cfg.name,
                    description: cfg.description || null,
                    sku: cfg.sku || null,
                    barcode: cfg.barcode || null,
                    unit: cfg.unit || 'PCS',
                    cost_price: cfg.cost_price,
                    mrp: cfg.mrp ?? null,
                    category_id: categoryId,
                    hsn_sac: regTax.hsn_sac ?? null,
                    tax_category: regTax.tax_category || 'standard',
                    tax_rate: regTax.tax_rate !== undefined && regTax.tax_rate !== null ? regTax.tax_rate : null,
                    tax_pricing_mode: regTax.tax_pricing_mode || null,
                    is_bundle: false
                };

                if (resetPrices || ownerChangedDefaultPrice) {
                    updates.selling_price = configPrice;
                    updates.demo_default_price = configPrice;
                }

                await existing.update(updates, { transaction: t });
                activeProducts.push(existing);
            } else {
                const created = await Product.create({
                    shop_id: shopId,
                    demo_catalog_key: cfg.demo_catalog_key,
                    name: cfg.name,
                    description: cfg.description || null,
                    sku: cfg.sku || null,
                    barcode: cfg.barcode || null,
                    unit: cfg.unit || 'PCS',
                    cost_price: cfg.cost_price,
                    selling_price: configPrice,
                    demo_default_price: configPrice,
                    mrp: cfg.mrp ?? null,
                    stock_quantity: cfg.stock_quantity,
                    category_id: categoryId,
                    hsn_sac: regTax.hsn_sac ?? null,
                    tax_category: regTax.tax_category || 'standard',
                    tax_rate: regTax.tax_rate !== undefined && regTax.tax_rate !== null ? regTax.tax_rate : null,
                    tax_pricing_mode: regTax.tax_pricing_mode || null,
                    is_bundle: false
                }, { transaction: t });
                activeProducts.push(created);
            }
        }

        return {
            products: activeProducts,
            nonCatalogCount: nonCatalogProducts.length
        };
    };

    if (transaction) {
        return run(transaction);
    }
    return sequelize.transaction(run);
}

/**
 * Updates regional settings on a demo shop without fabricating legally significant fields
 * (no invented GSTIN, TRN, CR, state, or address) and refreshes the 7 demo products'
 * regional tax classifications safely while preserving user selling-price edits.
 */
async function applyDemoRegionSettings(shop, payload = {}, transaction) {
    const prevCountry = String(shop.country || 'AE').toUpperCase();
    const nextCountry = payload.country ? String(payload.country).toUpperCase() : prevCountry;
    if (!['IN', 'AE', 'KW'].includes(nextCountry)) {
        throw new Error('Unsupported country selection');
    }

    const countryChanged = nextCountry !== prevCountry;
    const defaults = getDemoCountryDefaults(nextCountry);

    shop.country = defaults.country;
    // Always derive currency authoritatively from country
    shop.currency = defaults.currency;

    if (countryChanged) {
        shop.gst_enabled = defaults.gst_enabled;
        shop.vat_enabled = defaults.vat_enabled;
        shop.default_tax_pricing_mode = defaults.default_tax_pricing_mode;
        shop.round_off_mode = defaults.round_off_mode;

        // Clear stale region-specific identifiers when changing country unless explicitly sent
        if (nextCountry !== 'IN') {
            if (payload.gstin === undefined) shop.gstin = null;
            if (payload.state === undefined) shop.state = null;
        }
        if (nextCountry !== 'AE' && payload.trn === undefined) {
            shop.trn = null;
        }
        if (nextCountry !== 'KW' && payload.cr_number === undefined) {
            shop.cr_number = null;
        }
    }

    if (payload.vat_enabled !== undefined) {
        shop.vat_enabled = nextCountry === 'AE' ? toBooleanFlag(payload.vat_enabled) : false;
    }
    if (payload.gst_enabled !== undefined) {
        shop.gst_enabled = nextCountry === 'IN' ? toBooleanFlag(payload.gst_enabled) : false;
    }
    if (payload.default_tax_pricing_mode !== undefined) {
        shop.default_tax_pricing_mode = ['inclusive', 'exclusive'].includes(payload.default_tax_pricing_mode)
            ? payload.default_tax_pricing_mode
            : defaults.default_tax_pricing_mode;
    }
    if (payload.round_off_mode !== undefined && ['nearest', 'none'].includes(payload.round_off_mode)) {
        shop.round_off_mode = nextCountry === 'IN' ? payload.round_off_mode : 'none';
    }

    // Explicitly submitted regional compliance & operational fields only (never fabricated)
    if (payload.state !== undefined) {
        shop.state = payload.state && String(payload.state).trim() ? String(payload.state).trim() : null;
    }
    if (payload.gstin !== undefined) {
        shop.gstin = payload.gstin && String(payload.gstin).trim() ? String(payload.gstin).trim().toUpperCase() : null;
    }
    if (payload.trn !== undefined) {
        shop.trn = payload.trn && String(payload.trn).trim() ? String(payload.trn).trim() : null;
    }
    if (payload.cr_number !== undefined) {
        shop.cr_number = payload.cr_number && String(payload.cr_number).trim() ? String(payload.cr_number).trim() : null;
    }
    if (payload.bank_name !== undefined) shop.bank_name = payload.bank_name || null;
    if (payload.bank_account_number !== undefined) shop.bank_account_number = payload.bank_account_number || null;
    if (payload.bank_iban_ifsc !== undefined) shop.bank_iban_ifsc = payload.bank_iban_ifsc || null;
    if (payload.upi_id !== undefined) shop.upi_id = payload.upi_id || null;
    if (payload.invoice_declaration !== undefined) shop.invoice_declaration = payload.invoice_declaration || null;
    if (payload.invoice_notes !== undefined) shop.invoice_notes = payload.invoice_notes || null;

    await shop.save({ transaction });

    await provisionDemoCatalog(shop.id, {
        resetPrices: false,
        country: nextCountry,
        transaction
    });

    return shop;
}

module.exports = {
    getDemoUsageSummary,
    provisionDemoCatalog,
    applyDemoRegionSettings
};
