const Joi = require('joi');
const { sequelize } = require('../../../database/database');
const { Product, BundleItem, Shop } = require('../../../database/models');
const { Op } = require('sequelize');
const { getPlanLimits } = require('../middleware/planMiddleware');
const uploadMiddleware = require('../middleware/upload');
const { DEMO_PRODUCT_KEYS } = require('../config/demoCatalog');

const normalizeTaxRateInput = (raw) => {
    if (raw === undefined || raw === null || raw === '') return null;
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) return null;
    const decimal = num > 1 ? num / 100 : num;
    if (decimal > 1) return null;
    return Math.round(decimal * 10000) / 10000;
};

const productSchema = Joi.object({
    name: Joi.string().required(),
    barcode: Joi.string().allow('', null),
    sku: Joi.string().max(50).allow('', null),
    unit: Joi.string().max(20).allow('', null).default('PCS'),
    hsn_sac: Joi.string().max(20).allow('', null),
    cost_price: Joi.number().min(0).required(),
    selling_price: Joi.number().min(0).required(),
    mrp: Joi.number().min(0).allow(null, ''),
    stock_quantity: Joi.number().integer().min(0).required(),
    is_bundle: Joi.boolean().default(false),
    bundle_items: Joi.alternatives().try(
        Joi.array().items(
            Joi.object({
                product_id: Joi.string().uuid().required(),
                quantity: Joi.number().integer().min(1).required()
            })
        ),
        Joi.string().custom((value, helpers) => {
            try {
                const parsed = JSON.parse(value);
                if (!Array.isArray(parsed)) throw new Error();
                return parsed;
            } catch (e) {
                return helpers.error('any.invalid');
            }
        })
    ).when('is_bundle', { is: true, then: Joi.required() }).default([]),
    category_id: Joi.string().uuid().allow(null, '').optional(),
    tax_category: Joi.string().valid('standard', 'zero_rated', 'exempt').default('standard'),
    tax_rate: Joi.number().min(0).max(100).allow(null, '').optional(),
    tax_pricing_mode: Joi.string().valid('inclusive', 'exclusive').allow(null, '').optional(),
    image: Joi.any()
}).unknown(true);

const listProducts = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { search = '', category_id } = req.query;
        const shop = await Shop.findByPk(shop_id, { attributes: ['id', 'is_demo'] });

        const where = {
            shop_id,
            [Op.or]: [
                { name: { [Op.iLike]: `%${search}%` } },
                { barcode: { [Op.iLike]: `%${search}%` } },
                { sku: { [Op.iLike]: `%${search}%` } }
            ]
        };

        if (shop?.is_demo) {
            where.demo_catalog_key = { [Op.in]: DEMO_PRODUCT_KEYS };
        }

        // Filter by category if provided; if 'uncategorized', fetch products with no category
        if (category_id === 'uncategorized') {
            where.category_id = null;
        } else if (category_id) {
            where.category_id = category_id;
        }

        const products = await Product.findAll({
            where,
            order: [['name', 'ASC']]
        });

        res.json(products);
    } catch (error) {
        console.error('List Products Error:', error);
        res.status(500).json({ error: 'Failed to fetch products' });
    }
};

const getProduct = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { id } = req.params;
        const shop = await Shop.findByPk(shop_id, { attributes: ['id', 'is_demo'] });

        const where = { id, shop_id };
        if (shop?.is_demo) {
            where.demo_catalog_key = { [Op.in]: DEMO_PRODUCT_KEYS };
        }

        const product = await Product.findOne({ where });

        if (!product) {
            return res.status(404).json({ error: 'Product not found' });
        }

        res.json(product);
    } catch (error) {
        console.error('Get Product Error:', error);
        res.status(500).json({ error: 'Failed to fetch product' });
    }
};

const createProduct = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const shop_id = req.user.shop_id;
        const shop = await Shop.findByPk(shop_id, { transaction: t });
        if (shop?.is_demo) {
            await t.rollback();
            return res.status(403).json({
                error: 'Demo accounts cannot add products. You may edit selling prices of the 7 demo products.',
                code: 'DEMO_PRODUCT_CREATE_FORBIDDEN',
                is_demo: true
            });
        }
        
        // Parse bundle_items if sent as string (multipart/form-data limitation)
        let { name, barcode, sku, unit, hsn_sac, cost_price, selling_price, stock_quantity, mrp, is_bundle, bundle_items, category_id, tax_category, tax_rate, tax_pricing_mode } = req.body;
        const image_path = req.file ? uploadMiddleware.processImageToDataUri(req.file, 'product') : null;

        if (typeof bundle_items === 'string') {
            try {
                bundle_items = JSON.parse(bundle_items);
            } catch (e) {
                bundle_items = [];
            }
        }

        // Ensure boolean conversion
        is_bundle = is_bundle === 'true' || is_bundle === true;

        // Check plan limits
        const limits = getPlanLimits(shop.plan);
        const productCount = await Product.count({ where: { shop_id } });

        if (productCount >= limits.maxProducts) {
            await t.rollback();
            return res.status(403).json({
                error: 'Limit reached',
                message: `You have reached the limit of ${limits.maxProducts} products for the ${shop.plan} plan. Please upgrade to add more.`
            });
        }

        const normalizedBarcode = barcode && String(barcode).trim() ? String(barcode).trim() : null;

        // Check barcode uniqueness within shop if provided
        if (normalizedBarcode) {
            const existingProduct = await Product.findOne({
                where: { shop_id, barcode: normalizedBarcode }
            });
            if (existingProduct) {
                await t.rollback();
                return res.status(400).json({ error: 'Barcode already exists in this shop' });
            }
        }

        const normalizedTaxRate = normalizeTaxRateInput(tax_rate);
        const normalizedPricingMode = ['inclusive', 'exclusive'].includes(tax_pricing_mode) ? tax_pricing_mode : null;

        const product = await Product.create({
            shop_id,
            name,
            barcode: normalizedBarcode,
            sku: sku && String(sku).trim() ? String(sku).trim() : null,
            unit: unit && String(unit).trim() ? String(unit).trim() : 'PCS',
            hsn_sac: hsn_sac && String(hsn_sac).trim() ? String(hsn_sac).trim() : null,
            cost_price,
            selling_price,
            stock_quantity: is_bundle ? 0 : stock_quantity, // Bundles don't have direct stock
            mrp: mrp === '' ? null : mrp,
            is_bundle,
            image_path,
            category_id: category_id || null,
            tax_category: ['standard', 'zero_rated', 'exempt'].includes(tax_category) ? tax_category : 'standard',
            tax_rate: normalizedTaxRate,
            tax_pricing_mode: normalizedPricingMode
        }, { transaction: t });

        if (is_bundle && bundle_items && bundle_items.length > 0) {
            const items = bundle_items.map(item => ({
                bundle_id: product.id,
                product_id: item.product_id,
                quantity: item.quantity
            }));
            await BundleItem.bulkCreate(items, { transaction: t });

            // Auto-calculate cost price for bundle based on components if not provided or 0? 
            // For now, we assume user provides cost price or we could calc it. 
            // Let's stick to user input for simplicity unless requested otherwise.
        }

        await t.commit();
        res.status(201).json(product);
    } catch (error) {
        await t.rollback();
        console.error('Create Product Error:', error);
        res.status(500).json({ error: 'Failed to create product' });
    }
};

const updateProduct = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const shop_id = req.user.shop_id;
        const { id } = req.params;
        const shop = req.shop || await Shop.findByPk(shop_id, { transaction: t });

        const product = await Product.findOne({ where: { id, shop_id }, transaction: t });

        if (!product) {
            await t.rollback();
            return res.status(404).json({ error: 'Product not found' });
        }

        if (shop?.is_demo) {
            if (!product.demo_catalog_key || !DEMO_PRODUCT_KEYS.includes(product.demo_catalog_key)) {
                await t.rollback();
                return res.status(403).json({
                    error: 'Only active predefined demo catalogue products can be updated in Demo Mode.',
                    code: 'DEMO_CATALOG_MEMBERSHIP_REQUIRED',
                    is_demo: true
                });
            }

            if (req.file) {
                await t.rollback();
                return res.status(403).json({
                    error: 'Demo users can only edit selling price. Images cannot be modified.',
                    code: 'DEMO_PROTECTED_FIELD',
                    is_demo: true
                });
            }

            const nonPriceKeys = Object.keys(req.body || {}).filter((k) => k !== 'selling_price');
            if (nonPriceKeys.length > 0) {
                await t.rollback();
                return res.status(403).json({
                    error: `Demo users may update selling_price only. Rejected protected fields: ${nonPriceKeys.join(', ')}`,
                    code: 'DEMO_PROTECTED_FIELD',
                    protected_fields: nonPriceKeys,
                    is_demo: true
                });
            }

            const nextSellingPrice = Number(req.body?.selling_price);
            if (!Number.isFinite(nextSellingPrice) || nextSellingPrice < 0) {
                await t.rollback();
                return res.status(400).json({ error: 'Valid non-negative selling_price is required' });
            }

            await product.update({ selling_price: nextSellingPrice }, { transaction: t });
            await t.commit();
            return res.json(product);
        }
        
        let { name, barcode, sku, unit, hsn_sac, cost_price, selling_price, stock_quantity, mrp, is_bundle, bundle_items, category_id, tax_category, tax_rate, tax_pricing_mode, remove_image } = req.body;
        let image_path = req.file ? uploadMiddleware.processImageToDataUri(req.file, 'product') : undefined;
        if (!req.file && (remove_image === 'true' || remove_image === true)) {
            image_path = null;
        }

        if (typeof bundle_items === 'string') {
            try {
                bundle_items = JSON.parse(bundle_items);
            } catch (e) {
                bundle_items = [];
            }
        }

        // Ensure boolean conversion if it comes as string
        if (is_bundle !== undefined) {
            is_bundle = is_bundle === 'true' || is_bundle === true;
        }

        const normalizedBarcode = barcode !== undefined ? (barcode && String(barcode).trim() ? String(barcode).trim() : null) : undefined;

        // Check barcode uniqueness if changed
        if (normalizedBarcode && normalizedBarcode !== product.barcode) {
            const existingProduct = await Product.findOne({
                where: { shop_id, barcode: normalizedBarcode }
            });
            if (existingProduct) {
                await t.rollback();
                return res.status(400).json({ error: 'Barcode already exists in this shop' });
            }
        }

        const updatePayload = {
            name,
            ...(normalizedBarcode !== undefined && { barcode: normalizedBarcode }),
            ...(sku !== undefined && { sku: sku && String(sku).trim() ? String(sku).trim() : null }),
            ...(unit !== undefined && { unit: unit && String(unit).trim() ? String(unit).trim() : 'PCS' }),
            ...(hsn_sac !== undefined && { hsn_sac: hsn_sac && String(hsn_sac).trim() ? String(hsn_sac).trim() : null }),
            cost_price,
            selling_price,
            stock_quantity: (is_bundle || product.is_bundle) ? 0 : stock_quantity,
            mrp: mrp === '' ? null : mrp,
            ...(is_bundle !== undefined && { is_bundle }),
            ...(image_path !== undefined && { image_path }),
            ...(category_id !== undefined && { category_id: category_id || null }),
            ...(['standard', 'zero_rated', 'exempt'].includes(tax_category) && { tax_category })
        };

        if (tax_rate !== undefined) {
            updatePayload.tax_rate = normalizeTaxRateInput(tax_rate);
        }
        if (tax_pricing_mode !== undefined) {
            updatePayload.tax_pricing_mode = ['inclusive', 'exclusive'].includes(tax_pricing_mode) ? tax_pricing_mode : null;
        }

        await product.update(updatePayload, { transaction: t });

        if ((is_bundle || product.is_bundle) && bundle_items) {
            // Replace bundle items
            await BundleItem.destroy({ where: { bundle_id: id }, transaction: t });
            if (bundle_items.length > 0) {
                const items = bundle_items.map(item => ({
                    bundle_id: id,
                    product_id: item.product_id,
                    quantity: item.quantity
                }));
                await BundleItem.bulkCreate(items, { transaction: t });
            }
        }

        await t.commit();
        res.json(product);
    } catch (error) {
        await t.rollback();
        console.error('Update Product Error:', error);
        res.status(500).json({ error: 'Failed to update product' });
    }
};

const deleteProduct = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { id } = req.params;
        const shop = await Shop.findByPk(shop_id, { attributes: ['id', 'is_demo'] });

        if (shop?.is_demo) {
            return res.status(403).json({
                error: 'Demo accounts cannot delete predefined demo products.',
                code: 'DEMO_PRODUCT_DELETE_FORBIDDEN',
                is_demo: true
            });
        }

        const product = await Product.findOne({ where: { id, shop_id } });

        if (!product) {
            return res.status(404).json({ error: 'Product not found' });
        }

        await product.destroy();

        res.json({ message: 'Product deleted successfully' });
    } catch (error) {
        console.error('Delete Product Error:', error);
        res.status(500).json({ error: 'Failed to delete product' });
    }
};

module.exports = {
    listProducts,
    getProduct,
    createProduct,
    updateProduct,
    deleteProduct,
    productSchema
};
