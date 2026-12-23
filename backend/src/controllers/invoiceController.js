const Joi = require('joi');
const { Op } = require('sequelize');
const { sequelize } = require('../../../database/database');
const { Shop, Product, Invoice, InvoiceItem, InvoiceRevision, BundleItem, Customer, StockAdjustment, DiscountCode, CreditNote, CreditNoteItem } = require('../../../database/models');

const { calculateInvoice } = require('../utils/invoiceCalculationEngine');
const { resolveIndianState } = require('../config/countryConfig');
const { DEMO_PRODUCT_KEYS } = require('../config/demoCatalog');
const { getDemoUsageSummary } = require('../services/demoService');

// ─── Inline ZATCA-compliant GCC/UAE TLV Base64 Encoder ──────────────────────
function generateGCC_TLV_Base64({ sellerName, vatNumber, timestamp, invoiceTotal, vatTotal }) {
    function encodeTLV(tag, value) {
        const valueBytes = Buffer.from(value, 'utf8');
        return Buffer.concat([Buffer.from([tag]), Buffer.from([valueBytes.length]), valueBytes]);
    }
    const dt = timestamp instanceof Date ? timestamp.toISOString() : new Date().toISOString();
    const tlvBuffer = Buffer.concat([
        encodeTLV(1, String(sellerName || '')),
        encodeTLV(2, String(vatNumber || '')),
        encodeTLV(3, dt),
        encodeTLV(4, parseFloat(invoiceTotal || 0).toFixed(2)),
        encodeTLV(5, parseFloat(vatTotal || 0).toFixed(2))
    ]);
    return tlvBuffer.toString('base64');
}

const invoiceSchema = Joi.object({
    idempotency_key: Joi.string().allow('', null),
    expected_version: Joi.number().integer().min(1).optional(),
    customer_name: Joi.string().allow('', null),
    customer_phone: Joi.string().allow('', null),
    customer_email: Joi.string().allow('', null).email(),
    customer_address: Joi.string().allow('', null),
    customer_id: Joi.string().uuid().allow('', null),
    buyer_tax_id: Joi.string().allow('', null),
    place_of_supply_state: Joi.string().allow('', null),
    place_of_supply_code: Joi.string().allow('', null),
    is_counter_sale: Joi.boolean().default(false),
    reverse_charge: Joi.boolean().default(false),
    payment_method: Joi.string().allow('', null).default('cash'),
    finance_company: Joi.string().allow('', null),
    notes: Joi.string().allow('', null),
    declaration: Joi.string().allow('', null),
    discount: Joi.number().min(0).default(0),
    discount_code: Joi.string().allow('', null),
    paid_amount: Joi.number().min(0).required(),
    save_to_customer_master: Joi.boolean().optional(),
    saveToCustomerMaster: Joi.boolean().optional(),
    items: Joi.array().items(
        Joi.object({
            product_id: Joi.string().uuid().allow('', null),
            item_name: Joi.string().allow('', null),
            item_description: Joi.string().allow('', null),
            sku: Joi.string().allow('', null),
            hsn_sac: Joi.string().allow('', null),
            unit: Joi.string().allow('', null).default('PCS'),
            unit_price: Joi.number().min(0).optional(),
            entered_unit_price: Joi.number().min(0).optional(),
            tax_pricing_mode: Joi.string().valid('inclusive', 'exclusive').allow('', null).optional(),
            is_rate_overridden: Joi.boolean().default(false),
            cost_price: Joi.number().min(0).optional(),
            mrp: Joi.number().min(0).allow(null).optional(),
            discount: Joi.number().min(0).default(0),
            tax_rate: Joi.number().min(0).allow(null).optional(),
            tax_category: Joi.string().allow('', null).default('standard'),
            is_custom_item: Joi.boolean().optional(),
            quantity: Joi.number().integer().min(1).required()
        })
    ).min(1).required()
});

const createInvoice = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const shop_id = req.user.shop_id;
        const user_id = req.user.id;
        const {
            idempotency_key,
            items,
            customer_id,
            customer_name,
            customer_phone,
            customer_email,
            customer_address,
            buyer_tax_id,
            place_of_supply_state,
            place_of_supply_code,
            is_counter_sale,
            save_to_customer_master,
            saveToCustomerMaster,
            reverse_charge,
            payment_method,
            finance_company,
            notes,
            declaration,
            discount,
            discount_code,
            paid_amount
        } = req.body;

        // Lock Shop row FIRST inside transaction so invoice sequence, idempotency,
        // and demo lifetime allowance checks are strictly atomic and concurrency-safe.
        const shop = await Shop.findByPk(shop_id, { lock: t.LOCK.UPDATE, transaction: t });
        if (!shop) {
            await t.rollback();
            return res.status(404).json({ error: 'Shop not found' });
        }
        if (shop.active === false || shop.active === 0 || shop.active === 'false') {
            await t.rollback();
            return res.status(403).json({ error: 'Account Suspended' });
        }

        // Idempotency check to prevent duplicate invoice submission
        if (idempotency_key) {
            const existingInvoice = await Invoice.findOne({
                where: { shop_id, idempotency_key },
                include: [{ model: InvoiceItem, as: 'items', include: [Product] }],
                transaction: t
            });
            if (existingInvoice) {
                await t.rollback();
                const out = existingInvoice.get ? existingInvoice.get({ plain: true }) : existingInvoice;
                if (shop.is_demo) out.demo_usage = getDemoUsageSummary(shop);
                return res.status(200).json(out);
            }
        }

        // Demo Lifetime Invoice Limit OR Monthly Plan Limit Check
        if (shop.is_demo) {
            const demoUsage = getDemoUsageSummary(shop);
            if (demoUsage.limit_reached) {
                await t.rollback();
                return res.status(403).json({
                    error: 'Demo invoice limit reached',
                    code: 'DEMO_INVOICE_LIMIT_REACHED',
                    is_demo: true,
                    demo_usage: demoUsage,
                    message: `Demo account allowance exhausted (${demoUsage.used}/${demoUsage.limit} finalized invoices used). Please create your own store account to continue billing.`
                });
            }
        } else {
            const { getPlanLimits } = require('../middleware/planMiddleware');
            const planLimits = getPlanLimits(shop.plan);
            const invoicesPerMonthLimit = planLimits.invoicesPerMonth || Infinity;

            if (invoicesPerMonthLimit !== Infinity) {
                const now = new Date();
                const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

                const monthlyCount = await Invoice.count({
                    where: {
                        shop_id,
                        created_at: { [Op.gte]: startOfMonth }
                    },
                    transaction: t
                });

                if (monthlyCount >= invoicesPerMonthLimit) {
                    await t.rollback();
                    return res.status(403).json({
                        error: 'Monthly Invoice Limit Reached',
                        limit: invoicesPerMonthLimit,
                        used: monthlyCount,
                        message: `Limit of ${invoicesPerMonthLimit} invoices reached for this month on the ${shop.plan.toUpperCase()} plan.`
                    });
                }
            }
        }

        // Process items & validate/deduct stock via StockAdjustment ledger
        const processedItems = [];
        for (const item of items) {
            if (shop.is_demo && (!item.product_id || item.is_custom_item)) {
                await t.rollback();
                return res.status(403).json({
                    error: 'Custom unlinked items are not permitted in Demo Mode. Select from the 7 predefined demo products.',
                    code: 'DEMO_CUSTOM_ITEM_FORBIDDEN',
                    is_demo: true
                });
            }

            let product = null;
            if (item.product_id) {
                product = await Product.findOne({
                    where: { id: item.product_id, shop_id },
                    include: [{ model: BundleItem, as: 'bundleItems' }],
                    lock: t.LOCK.UPDATE,
                    transaction: t
                });

                if (!product) {
                    await t.rollback();
                    return res.status(404).json({ error: `Product not found: ${item.product_id}` });
                }

                if (shop.is_demo && (!product.demo_catalog_key || !DEMO_PRODUCT_KEYS.includes(product.demo_catalog_key))) {
                    await t.rollback();
                    return res.status(403).json({
                        error: `Product "${product.name}" is outside the active 7-product demo catalogue.`,
                        code: 'DEMO_CATALOG_MEMBERSHIP_REQUIRED',
                        is_demo: true
                    });
                }

                if (product.is_bundle) {
                    for (const bundleItem of product.bundleItems) {
                        const component = await Product.findByPk(bundleItem.product_id, { transaction: t });
                        const requiredQty = bundleItem.quantity * item.quantity;

                        if (component.stock_quantity < requiredQty) {
                            await t.rollback();
                            return res.status(400).json({ error: `Insufficient stock for bundle component: ${component.name}` });
                        }

                        // Deduct component stock & record StockAdjustment ledger entry
                        await component.update({
                            stock_quantity: component.stock_quantity - requiredQty
                        }, { transaction: t });

                        await StockAdjustment.create({
                            shop_id,
                            product_id: component.id,
                            quantity_change: -requiredQty,
                            type: 'remove',
                            reason: `Invoice sale (Bundle Component: ${product.name})`,
                            adjusted_by: user_id
                        }, { transaction: t });
                    }
                } else {
                    if (product.stock_quantity < item.quantity) {
                        await t.rollback();
                        return res.status(400).json({ error: `Insufficient stock for ${product.name}` });
                    }

                    await product.update({
                        stock_quantity: product.stock_quantity - item.quantity
                    }, { transaction: t });

                    await StockAdjustment.create({
                        shop_id,
                        product_id: product.id,
                        quantity_change: -item.quantity,
                        type: 'remove',
                        reason: 'Invoice sale',
                        adjusted_by: user_id
                    }, { transaction: t });
                }
            }

            const catalogUnitPrice = product ? parseFloat(product.selling_price) : null;
            const rawUnitPriceInput = item.entered_unit_price !== undefined ? item.entered_unit_price : item.unit_price;
            const unitPrice = rawUnitPriceInput !== undefined ? parseFloat(rawUnitPriceInput) : (catalogUnitPrice ?? 0);
            const priceDiffersFromCatalog = product && catalogUnitPrice !== null && Math.abs(unitPrice - catalogUnitPrice) > 0.0001;
            const isRateOverridden = product ? Boolean(item.is_rate_overridden || priceDiffersFromCatalog) : false;

            if (isRateOverridden && req.user.role !== 'admin') {
                await t.rollback();
                return res.status(403).json({ error: 'Only administrators can override product catalog rates' });
            }

            const shopPlainForItem = shop.get ? shop.get({ plain: true }) : shop;
            const effectiveTaxPricingMode = isRateOverridden
                ? 'inclusive'
                : (item.tax_pricing_mode ?? (product ? product.tax_pricing_mode : null) ?? shopPlainForItem.default_tax_pricing_mode ?? null);

            const effectiveTaxRate = item.tax_rate !== undefined && item.tax_rate !== null && item.tax_rate !== ''
                ? parseFloat(item.tax_rate)
                : (product && product.tax_rate !== undefined && product.tax_rate !== null && product.tax_rate !== '' ? parseFloat(product.tax_rate) : null);

            processedItems.push({
                product_id: product ? product.id : null,
                item_name: item.item_name || (product ? product.name : 'Custom Item'),
                item_description: item.item_description || (product ? product.description : ''),
                sku: item.sku || (product ? (product.sku || product.barcode || '') : ''),
                hsn_sac: item.hsn_sac !== undefined ? item.hsn_sac : (product ? (product.hsn_sac || '') : ''),
                unit: item.unit || (product ? (product.unit || 'PCS') : 'PCS'),
                unit_price: unitPrice,
                entered_unit_price: unitPrice,
                cost_price: item.cost_price !== undefined ? parseFloat(item.cost_price) : (product ? parseFloat(product.cost_price) : 0),
                mrp: item.mrp !== undefined ? (item.mrp ? parseFloat(item.mrp) : null) : (product && product.mrp ? parseFloat(product.mrp) : null),
                quantity: parseInt(item.quantity, 10),
                discount: parseFloat(item.discount || 0),
                tax_category: item.tax_category || (product ? product.tax_category : 'standard'),
                tax_pricing_mode: effectiveTaxPricingMode,
                is_rate_overridden: isRateOverridden,
                tax_rate: effectiveTaxRate,
                is_custom_item: Boolean(!product || item.is_custom_item)
            });
        }

        const shopPlain = shop.get ? shop.get({ plain: true }) : shop;

        // Validate and atomically redeem optional discount code inside transaction
        let appliedDiscountCode = null;
        let couponDiscountAmount = 0;
        let couponTaxScope = 'pre_tax';
        const preDiscountBase = processedItems.reduce(
            (sum, line) => sum + Math.max(0, (Number(line.unit_price || 0) * Number(line.quantity || 1)) - Number(line.discount || 0)),
            0
        );

        if (discount_code && String(discount_code).trim()) {
            const normalizedCode = String(discount_code).trim().toUpperCase();
            const dc = await DiscountCode.findOne({
                where: {
                    shop_id,
                    code: normalizedCode,
                    active: true,
                    [Op.or]: [{ expires_at: null }, { expires_at: { [Op.gte]: new Date() } }]
                },
                lock: t.LOCK.UPDATE,
                transaction: t
            });

            if (!dc) {
                await t.rollback();
                return res.status(400).json({ error: 'Invalid or expired discount code' });
            }
            if (dc.max_uses && dc.used_count >= dc.max_uses) {
                await t.rollback();
                return res.status(400).json({ error: 'Discount code usage limit reached' });
            }
            if (preDiscountBase < parseFloat(dc.min_order_amount || 0)) {
                await t.rollback();
                return res.status(400).json({ error: `Minimum order amount is ${dc.min_order_amount}` });
            }

            const rawCouponDiscount = dc.type === 'percent'
                ? (preDiscountBase * parseFloat(dc.value) / 100)
                : parseFloat(dc.value);
            couponDiscountAmount = Math.min(rawCouponDiscount, preDiscountBase);
            couponTaxScope = dc.tax_scope || 'pre_tax';
            appliedDiscountCode = dc.code;

            await dc.increment('used_count', { by: 1, transaction: t });
        }

        const manualGlobalDiscount = parseFloat(discount || 0);
        const preTaxGlobalDiscount = manualGlobalDiscount + (couponTaxScope === 'pre_tax' ? couponDiscountAmount : 0);
        const postTaxCouponDiscount = couponTaxScope === 'post_tax' ? couponDiscountAmount : 0;

        // Run Authoritative Calculation Engine
        let calculation;
        try {
            calculation = calculateInvoice({
                items: processedItems,
                shop: shopPlain,
                globalDiscount: preTaxGlobalDiscount,
                postTaxDiscount: postTaxCouponDiscount,
                paidAmount: paid_amount !== undefined && paid_amount !== null ? paid_amount : 0,
                sellerState: shopPlain.state || shopPlain.address || '',
                buyerState: place_of_supply_state || '',
                buyerCode: place_of_supply_code || '',
                buyerTaxId: buyer_tax_id || '',
                buyerAddress: customer_address || '',
                isCounterSale: Boolean(is_counter_sale),
                reverseCharge: Boolean(reverse_charge),
                strict: true
            });
        } catch (calcError) {
            await t.rollback();
            return res.status(400).json({
                error: calcError.message,
                code: calcError.code || 'INVOICE_CALCULATION_ERROR',
                validationErrors: calcError.validationErrors || []
            });
        }

        const { items: calcItems, totals, meta } = calculation;

        // Customer link / opt-in creation (never silently overwrite Customer Master)
        const shouldSaveCustomerMaster = Boolean(save_to_customer_master ?? saveToCustomerMaster);
        let customerRecord = null;
        if (customer_id) {
            customerRecord = await Customer.findOne({
                where: { id: customer_id, shop_id },
                transaction: t
            });
            if (!customerRecord) {
                await t.rollback();
                return res.status(400).json({ error: 'Selected customer not found for this shop' });
            }
        } else {
            const searchConditions = [];
            if (customer_phone && customer_phone.trim()) searchConditions.push({ phone: customer_phone.trim() });
            if (customer_email && customer_email.trim()) searchConditions.push({ email: customer_email.trim() });

            if (searchConditions.length > 0) {
                customerRecord = await Customer.findOne({
                    where: { shop_id, [Op.or]: searchConditions },
                    transaction: t
                });
            }
        }

        const effectiveCustomerName = (customer_name && customer_name.trim()) ? customer_name.trim() : 'Walk-in Customer';

        if (customerRecord) {
            if (shouldSaveCustomerMaster && req.user.role === 'admin') {
                const updates = {};
                if (effectiveCustomerName !== 'Walk-in Customer' && customerRecord.name !== effectiveCustomerName) updates.name = effectiveCustomerName;
                if (customer_phone && customer_phone.trim() && customerRecord.phone !== customer_phone.trim()) updates.phone = customer_phone.trim();
                if (customer_email && customer_email.trim() && customerRecord.email !== customer_email.trim()) updates.email = customer_email.trim();
                if (customer_address !== undefined && customer_address !== null && customerRecord.address !== customer_address.trim()) {
                    updates.address = customer_address.trim() || null;
                }

                if (Object.keys(updates).length > 0) {
                    await customerRecord.update(updates, { transaction: t });
                }
            }
        } else if (
            shouldSaveCustomerMaster &&
            (effectiveCustomerName !== 'Walk-in Customer' || (customer_phone && customer_phone.trim()) || (customer_email && customer_email.trim()))
        ) {
            customerRecord = await Customer.create({
                shop_id,
                name: effectiveCustomerName,
                phone: customer_phone ? customer_phone.trim() : null,
                email: customer_email ? customer_email.trim() : null,
                address: customer_address ? customer_address.trim() : null
            }, { transaction: t });
        }

        // Next invoice number
        const lastInvoice = await Invoice.findOne({
            where: { shop_id },
            order: [['invoice_number', 'DESC']],
            transaction: t
        });
        const nextInvoiceNumber = lastInvoice ? lastInvoice.invoice_number + 1 : 1;

        // GCC TLV Base64 QR Generation (specifically required for UAE / GCC compliance)
        let qr_code_data = null;
        if (meta.country === 'AE') {
            qr_code_data = generateGCC_TLV_Base64({
                sellerName: shopPlain.name,
                vatNumber: shopPlain.trn,
                timestamp: new Date(),
                invoiceTotal: totals.grand_total,
                vatTotal: totals.tax_total
            });
        }

        // Create Invoice
        const invoice = await Invoice.create({
            shop_id,
            user_id,
            idempotency_key: idempotency_key || null,
            invoice_number: nextInvoiceNumber,
            country: meta.country,
            currency: meta.currency,
            tax_mode: meta.tax_mode,
            invoice_type: 'tax_invoice',
            lifecycle_status: 'finalized',
            version_number: 1,
            subtotal: totals.gross_subtotal,
            taxable_total: totals.taxable_total,
            item_discount_total: totals.total_line_discount,
            tax_total: totals.tax_total,
            cgst_total: totals.cgst_total,
            sgst_total: totals.sgst_total,
            igst_total: totals.igst_total,
            round_off: totals.round_off,
            grand_total: totals.grand_total,
            discount: totals.global_discount,
            discount_code: appliedDiscountCode,
            coupon_discount_amount: couponDiscountAmount,
            calculation_version: meta.calculation_version || 2,
            paid_amount: totals.paid_amount,
            due_amount: totals.due_amount,
            status: totals.due_amount <= 0 ? 'paid' : 'partial',
            customer_name: effectiveCustomerName,
            customer_phone: customer_phone ? customer_phone.trim() : null,
            customer_email: customer_email ? customer_email.trim() : null,
            customer_address: customer_address ? customer_address.trim() : (customerRecord ? customerRecord.address : null),
            customer_id: customerRecord ? customerRecord.id : null,
            buyer_tax_id: buyer_tax_id ? buyer_tax_id.trim() : null,
            place_of_supply_state: meta.place_of_supply_state || null,
            place_of_supply_code: meta.place_of_supply_code || null,
            reverse_charge: meta.is_reverse_charge,
            payment_method: payment_method || 'cash',
            finance_company: finance_company ? finance_company.trim() : null,
            notes: notes || shopPlain.invoice_notes || null,
            declaration: declaration || shopPlain.invoice_declaration || null,
            seller_name_snapshot: shopPlain.name,
            seller_address_snapshot: shopPlain.address,
            seller_phone_snapshot: shopPlain.phone,
            seller_email_snapshot: shopPlain.email,
            seller_tax_id_snapshot: shopPlain.trn || shopPlain.gstin || shopPlain.cr_number,
            seller_cr_number_snapshot: shopPlain.cr_number || null,
            seller_logo_snapshot: shopPlain.brand_logo || null,
            bank_details_snapshot: (shopPlain.bank_name || shopPlain.bank_account_number) ? {
                bank_name: shopPlain.bank_name || '',
                account_number: shopPlain.bank_account_number || '',
                iban_ifsc: shopPlain.bank_iban_ifsc || ''
            } : null,
            qr_code_data: qr_code_data || (shopPlain.country === 'IN' && shopPlain.upi_id ? `upi://pay?pa=${shopPlain.upi_id}&pn=${encodeURIComponent(shopPlain.name)}&am=${totals.grand_total}&cu=INR` : null)
        }, { transaction: t });

        // Bulk create InvoiceItems with full snapshot columns
        const itemsToCreate = calcItems.map(item => ({
            invoice_id: invoice.id,
            product_id: item.product_id,
            item_name: item.item_name,
            item_description: item.item_description,
            sku: item.sku,
            hsn_sac: item.hsn_sac,
            unit: item.unit,
            quantity: item.quantity,
            unit_price: item.unit_price,
            entered_unit_price: item.entered_unit_price,
            tax_pricing_mode: item.tax_pricing_mode,
            is_rate_overridden: item.is_rate_overridden,
            cost_price: item.cost_price,
            mrp: item.mrp,
            discount: item.discount,
            invoice_discount_allocated: item.invoice_discount_allocated,
            taxable_amount: item.taxable_amount,
            tax_rate: item.tax_rate,
            tax_amount: item.tax_amount,
            rcm_tax_amount: item.rcm_tax_amount,
            cgst_amount: item.cgst_amount,
            sgst_amount: item.sgst_amount,
            igst_amount: item.igst_amount,
            line_total: item.line_total,
            is_custom_item: item.is_custom_item
        }));

        await InvoiceItem.bulkCreate(itemsToCreate, { transaction: t });

        if (shop.is_demo) {
            await shop.increment('demo_invoices_used', { by: 1, transaction: t });
        }

        await t.commit();

        const completeInvoice = await Invoice.findOne({
            where: { id: invoice.id },
            include: [{ model: InvoiceItem, as: 'items', include: [Product] }]
        });

        const responsePayload = completeInvoice.get ? completeInvoice.get({ plain: true }) : completeInvoice;
        if (shop.is_demo) {
            await shop.reload();
            responsePayload.demo_usage = getDemoUsageSummary(shop);
        }

        res.status(201).json(responsePayload);
    } catch (error) {
        await t.rollback();
        console.error('Create Invoice Error:', error);
        res.status(500).json({ error: 'Failed to create invoice' });
    }
};

// PUT /api/invoices/:id — Edit / Revise Invoice with Optimistic Concurrency & Stock Delta Tracking
const updateInvoice = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const shop_id = req.user.shop_id;
        const user_id = req.user.id;
        const { id } = req.params;
        const {
            expected_version,
            items,
            customer_name,
            customer_phone,
            customer_email,
            customer_address,
            buyer_tax_id,
            place_of_supply_state,
            place_of_supply_code,
            is_counter_sale,
            reverse_charge,
            payment_method,
            notes,
            declaration,
            discount,
            paid_amount,
            save_to_customer_master,
            saveToCustomerMaster
        } = req.body;

        const invoice = await Invoice.findOne({
            where: { id, shop_id },
            include: [{ model: InvoiceItem, as: 'items' }],
            transaction: t
        });

        if (!invoice) {
            await t.rollback();
            return res.status(404).json({ error: 'Invoice not found' });
        }

        // Optimistic Concurrency Check
        if (expected_version !== undefined && invoice.version_number !== expected_version) {
            await t.rollback();
            return res.status(409).json({
                error: 'Conflict: Invoice was modified by another user. Reload latest data before saving.',
                current_version: invoice.version_number
            });
        }

        const shop = await Shop.findByPk(shop_id, { lock: t.LOCK.UPDATE, transaction: t });

        // Save Current Snapshot into InvoiceRevision table before updating
        await InvoiceRevision.create({
            invoice_id: invoice.id,
            revision_number: invoice.version_number,
            changed_by: user_id,
            changes_summary: { reason: 'Invoice edited', timestamp: new Date() },
            snapshot_data: invoice.toJSON()
        }, { transaction: t });

        const shopPlain = shop.get ? shop.get({ plain: true }) : shop;

        // Process stock deltas between old items and new items
        const oldItemsMap = new Map();
        for (const oldItem of invoice.items) {
            if (oldItem.product_id) {
                oldItemsMap.set(oldItem.product_id, (oldItemsMap.get(oldItem.product_id) || 0) + oldItem.quantity);
            }
        }

        const newItemsMap = new Map();
        const processedItems = [];

        for (const item of items) {
            if (shop.is_demo && (!item.product_id || item.is_custom_item)) {
                await t.rollback();
                return res.status(403).json({
                    error: 'Custom unlinked items are not permitted in Demo Mode.',
                    code: 'DEMO_CUSTOM_ITEM_FORBIDDEN',
                    is_demo: true
                });
            }

            let product = null;
            if (item.product_id) {
                product = await Product.findOne({ where: { id: item.product_id, shop_id }, transaction: t });
                if (shop.is_demo && (!product || !product.demo_catalog_key || !DEMO_PRODUCT_KEYS.includes(product.demo_catalog_key))) {
                    await t.rollback();
                    return res.status(403).json({
                        error: 'Revised invoice items must belong to the active 7-product demo catalogue.',
                        code: 'DEMO_CATALOG_MEMBERSHIP_REQUIRED',
                        is_demo: true
                    });
                }
                if (product) {
                    newItemsMap.set(product.id, (newItemsMap.get(product.id) || 0) + parseInt(item.quantity, 10));
                }
            }

            const catalogUnitPrice = product ? parseFloat(product.selling_price) : null;
            const rawUnitPriceInput = item.entered_unit_price !== undefined ? item.entered_unit_price : item.unit_price;
            const unitPrice = rawUnitPriceInput !== undefined ? parseFloat(rawUnitPriceInput) : (catalogUnitPrice ?? 0);
            const priceDiffersFromCatalog = product && catalogUnitPrice !== null && Math.abs(unitPrice - catalogUnitPrice) > 0.0001;
            const isRateOverridden = product ? Boolean(item.is_rate_overridden || priceDiffersFromCatalog) : false;

            if (isRateOverridden && req.user.role !== 'admin') {
                await t.rollback();
                return res.status(403).json({ error: 'Only administrators can override product catalog rates' });
            }

            const effectiveTaxPricingMode = isRateOverridden
                ? 'inclusive'
                : (item.tax_pricing_mode ?? (product ? product.tax_pricing_mode : null) ?? shopPlain.default_tax_pricing_mode ?? null);

            const effectiveTaxRate = item.tax_rate !== undefined && item.tax_rate !== null && item.tax_rate !== ''
                ? parseFloat(item.tax_rate)
                : (product && product.tax_rate !== undefined && product.tax_rate !== null && product.tax_rate !== '' ? parseFloat(product.tax_rate) : null);

            processedItems.push({
                product_id: product ? product.id : null,
                item_name: item.item_name || (product ? product.name : 'Custom Item'),
                item_description: item.item_description || (product ? product.description : ''),
                sku: item.sku || (product ? (product.sku || product.barcode || '') : ''),
                hsn_sac: item.hsn_sac !== undefined ? item.hsn_sac : (product ? (product.hsn_sac || '') : ''),
                unit: item.unit || (product ? (product.unit || 'PCS') : 'PCS'),
                unit_price: unitPrice,
                entered_unit_price: unitPrice,
                cost_price: parseFloat(item.cost_price !== undefined ? item.cost_price : (product ? product.cost_price : 0)),
                mrp: item.mrp ? parseFloat(item.mrp) : (product && product.mrp ? parseFloat(product.mrp) : null),
                quantity: parseInt(item.quantity, 10),
                discount: parseFloat(item.discount || 0),
                tax_category: item.tax_category || (product ? product.tax_category : 'standard'),
                tax_pricing_mode: effectiveTaxPricingMode,
                is_rate_overridden: isRateOverridden,
                tax_rate: effectiveTaxRate,
                is_custom_item: Boolean(!product || item.is_custom_item)
            });
        }

        // Apply Stock Deltas via StockAdjustment ledger
        const allProductIds = new Set([...oldItemsMap.keys(), ...newItemsMap.keys()]);
        for (const prodId of allProductIds) {
            const oldQty = oldItemsMap.get(prodId) || 0;
            const newQty = newItemsMap.get(prodId) || 0;
            const delta = newQty - oldQty;

            if (delta !== 0) {
                const targetProd = await Product.findOne({ where: { id: prodId, shop_id }, transaction: t });
                if (targetProd) {
                    const updatedStock = targetProd.stock_quantity - delta;
                    if (updatedStock < 0) {
                        await t.rollback();
                        return res.status(400).json({ error: `Insufficient stock for product: ${targetProd.name}` });
                    }

                    await targetProd.update({ stock_quantity: updatedStock }, { transaction: t });
                    await StockAdjustment.create({
                        shop_id,
                        product_id: targetProd.id,
                        quantity_change: -delta,
                        type: delta > 0 ? 'remove' : 'add',
                        reason: `Invoice #${invoice.invoice_number} revision stock adjustment`,
                        adjusted_by: user_id
                    }, { transaction: t });
                }
            }
        }

        // Run Authoritative Calculation Engine
        const country = invoice.country || shopPlain.country || 'AE';
        let calculation;
        try {
            calculation = calculateInvoice({
                items: processedItems,
                shop: { ...shopPlain, country },
                globalDiscount: discount || 0,
                paidAmount: paid_amount !== undefined && paid_amount !== null ? paid_amount : 0,
                sellerState: shopPlain.state || shopPlain.address || '',
                buyerState: place_of_supply_state !== undefined ? place_of_supply_state : (invoice.place_of_supply_state || ''),
                buyerCode: place_of_supply_code !== undefined ? place_of_supply_code : (invoice.place_of_supply_code || ''),
                buyerTaxId: buyer_tax_id !== undefined ? buyer_tax_id : (invoice.buyer_tax_id || ''),
                buyerAddress: customer_address !== undefined ? customer_address : (invoice.customer_address || ''),
                isCounterSale: Boolean(is_counter_sale),
                reverseCharge: Boolean(reverse_charge),
                strict: true
            });
        } catch (calcError) {
            await t.rollback();
            return res.status(400).json({
                error: calcError.message,
                code: calcError.code || 'INVOICE_CALCULATION_ERROR',
                validationErrors: calcError.validationErrors || []
            });
        }

        const { items: calcItems, totals, meta } = calculation;

        // Optionally update Customer Master directory (explicit admin opt-in only)
        if ((save_to_customer_master || saveToCustomerMaster) && req.user.role === 'admin' && invoice.customer_id) {
            const cust = await Customer.findOne({ where: { id: invoice.customer_id, shop_id }, transaction: t });
            if (cust) {
                await cust.update({
                    name: customer_name || cust.name,
                    phone: customer_phone || cust.phone,
                    email: customer_email || cust.email,
                    address: customer_address || cust.address
                }, { transaction: t });
            }
        }

        // Delete existing items and recreate new calculation items
        await InvoiceItem.destroy({ where: { invoice_id: id }, transaction: t });

        const itemsToCreate = calcItems.map(item => ({
            invoice_id: invoice.id,
            product_id: item.product_id,
            item_name: item.item_name,
            item_description: item.item_description,
            sku: item.sku,
            hsn_sac: item.hsn_sac,
            unit: item.unit,
            quantity: item.quantity,
            unit_price: item.unit_price,
            entered_unit_price: item.entered_unit_price,
            tax_pricing_mode: item.tax_pricing_mode,
            is_rate_overridden: item.is_rate_overridden,
            cost_price: item.cost_price,
            mrp: item.mrp,
            discount: item.discount,
            invoice_discount_allocated: item.invoice_discount_allocated,
            taxable_amount: item.taxable_amount,
            tax_rate: item.tax_rate,
            tax_amount: item.tax_amount,
            rcm_tax_amount: item.rcm_tax_amount,
            cgst_amount: item.cgst_amount,
            sgst_amount: item.sgst_amount,
            igst_amount: item.igst_amount,
            line_total: item.line_total,
            is_custom_item: item.is_custom_item
        }));

        await InvoiceItem.bulkCreate(itemsToCreate, { transaction: t });

        // Update Invoice record
        const nextVersion = invoice.version_number + 1;
        await invoice.update({
            lifecycle_status: 'revised',
            version_number: nextVersion,
            subtotal: totals.gross_subtotal,
            taxable_total: totals.taxable_total,
            item_discount_total: totals.total_line_discount,
            tax_total: totals.tax_total,
            cgst_total: totals.cgst_total,
            sgst_total: totals.sgst_total,
            igst_total: totals.igst_total,
            round_off: totals.round_off,
            grand_total: totals.grand_total,
            discount: totals.global_discount,
            calculation_version: meta.calculation_version || 2,
            paid_amount: totals.paid_amount,
            due_amount: totals.due_amount,
            status: totals.due_amount <= 0 ? 'paid' : 'partial',
            customer_name: customer_name || invoice.customer_name,
            customer_phone: customer_phone !== undefined ? customer_phone : invoice.customer_phone,
            customer_email: customer_email !== undefined ? customer_email : invoice.customer_email,
            customer_address: customer_address !== undefined ? customer_address : invoice.customer_address,
            buyer_tax_id: buyer_tax_id !== undefined ? buyer_tax_id : invoice.buyer_tax_id,
            place_of_supply_state: meta.place_of_supply_state || null,
            place_of_supply_code: meta.place_of_supply_code || null,
            reverse_charge: meta.is_reverse_charge,
            payment_method: payment_method || invoice.payment_method,
            notes: notes !== undefined ? notes : invoice.notes,
            declaration: declaration !== undefined ? declaration : invoice.declaration
        }, { transaction: t });

        await t.commit();

        const updatedInvoice = await Invoice.findOne({
            where: { id: invoice.id },
            include: [{ model: InvoiceItem, as: 'items', include: [Product] }]
        });

        res.json(updatedInvoice);
    } catch (error) {
        await t.rollback();
        console.error('Update Invoice Error:', error);
        res.status(500).json({ error: 'Failed to update invoice' });
    }
};

function parseInvoiceSearchTerm(search) {
    if (typeof search !== 'string') return null;
    const raw = search.trim();
    if (!raw) return null;

    const invMatch = raw.match(/^(?:inv(?:oice)?[\s#-]*)?#?\s*(\d+)$/i);
    if (!invMatch) {
        return {
            raw,
            digits: null,
            numericValue: null,
            trimmedZeroDigits: null,
            hasLeadingZeros: false
        };
    }

    const digits = invMatch[1];
    const parsed = parseInt(digits, 10);
    const trimmedZeroDigits = digits.replace(/^0+/, '') || '0';
    return {
        raw,
        digits,
        numericValue: Number.isInteger(parsed) && parsed > 0 && parsed <= 2147483647 ? parsed : null,
        trimmedZeroDigits,
        hasLeadingZeros: digits.length > trimmedZeroDigits.length
    };
}

function buildInvoiceSearchConditions({
    shop_id,
    search = '',
    historyCutoff = null,
    eligibleForReturn = false,
    sequelizeInstance = sequelize
}) {
    const andClauses = [];

    if (historyCutoff) {
        andClauses.push({ created_at: { [Op.gte]: historyCutoff } });
    }

    if (eligibleForReturn) {
        // Eligible for return: finalized invoices (including paid, partial, and unpaid).
        // Exclude only drafts and void/voided invoices.
        andClauses.push({
            [Op.or]: [{ status: null }, { status: { [Op.ne]: 'void' } }]
        });
        andClauses.push({
            [Op.or]: [{ lifecycle_status: null }, { lifecycle_status: { [Op.notIn]: ['draft', 'voided'] } }]
        });
    }

    const parsedSearch = parseInvoiceSearchTerm(search);
    if (parsedSearch) {
        const { raw, digits, numericValue, trimmedZeroDigits, hasLeadingZeros } = parsedSearch;
        const escapedRaw = raw.replace(/[\\%_]/g, '\\$&');
        const orClauses = [
            { customer_name: { [Op.iLike]: `%${escapedRaw}%` } },
            { customer_phone: { [Op.iLike]: `%${escapedRaw}%` } },
            { '$Customer.name$': { [Op.iLike]: `%${escapedRaw}%` } },
            { '$Customer.phone$': { [Op.iLike]: `%${escapedRaw}%` } }
        ];

        if (digits !== null) {
            if (numericValue !== null) {
                orClauses.push({ invoice_number: numericValue });
            }
            if (hasLeadingZeros) {
                const escapedDigits = digits.replace(/[\\%_]/g, '\\$&');
                const paddedExpr = sequelizeInstance.literal(
                    `CASE WHEN "Invoice"."invoice_number" < 1000 THEN LPAD(CAST("Invoice"."invoice_number" AS TEXT), 4, '0') ELSE CAST("Invoice"."invoice_number" AS TEXT) END`
                );
                orClauses.push(sequelizeInstance.where(paddedExpr, { [Op.iLike]: `%${escapedDigits}%` }));
            } else if (trimmedZeroDigits && trimmedZeroDigits !== '0') {
                const colRef = sequelizeInstance.col('Invoice.invoice_number');
                const textCast = sequelizeInstance.cast(colRef, 'TEXT');
                orClauses.push(sequelizeInstance.where(textCast, { [Op.iLike]: `%${trimmedZeroDigits}%` }));
            }
        }

        andClauses.push({ [Op.or]: orClauses });
    }

    return andClauses.length > 0 ? { shop_id, [Op.and]: andClauses } : { shop_id };
}

function summarizeInvoiceReturnEligibility(invoicePlain, creditNotesForInvoice = [], decimals = 2) {
    const scale = Math.pow(10, decimals);
    const toMinor = (v) => Math.round((parseFloat(v) || 0) * scale);
    const fromMinor = (m) => parseFloat((m / scale).toFixed(decimals));

    const invoiceItems = Array.isArray(invoicePlain?.items) ? invoicePlain.items : [];
    const creditNotes = Array.isArray(creditNotesForInvoice) ? creditNotesForInvoice : [];

    const returnedQtyByItem = new Map();
    const returnedLineTotalMinorByItem = new Map();
    let prevRefundedMinor = 0;

    for (const cn of creditNotes) {
        prevRefundedMinor += Math.max(0, toMinor(cn.total_refund || 0));
        for (const cni of (cn.items || [])) {
            const itemId = cni.invoice_item_id;
            if (!itemId) continue;
            returnedQtyByItem.set(itemId, (returnedQtyByItem.get(itemId) || 0) + Number(cni.quantity || 0));
            returnedLineTotalMinorByItem.set(
                itemId,
                (returnedLineTotalMinorByItem.get(itemId) || 0) + Math.max(0, toMinor(cni.line_total || 0))
            );
        }
    }

    const origGrandTotalMinor = Math.max(0, toMinor(invoicePlain?.grand_total || 0));
    const cappedRefundedMinor = Math.min(origGrandTotalMinor, prevRefundedMinor);
    const invoiceRemainingRefundMinor = Math.max(0, origGrandTotalMinor - cappedRefundedMinor);

    let totalSoldQty = 0;
    let totalReturnedQty = 0;
    let totalRemainingQty = 0;
    const itemsById = {};

    for (const item of invoiceItems) {
        const origQty = Math.max(0, Number(item.quantity || 0));
        const rawRetQty = Math.max(0, returnedQtyByItem.get(item.id) || 0);
        const retQty = Math.min(origQty, rawRetQty);
        const remQty = Math.max(0, origQty - retQty);

        const origLineMinor = Math.max(0, toMinor(item.line_total || 0));
        const rawRetLineMinor = Math.max(0, returnedLineTotalMinorByItem.get(item.id) || 0);
        const retLineMinor = Math.min(origLineMinor, rawRetLineMinor);
        const remLineMinor = Math.min(
            Math.max(0, origLineMinor - retLineMinor),
            invoiceRemainingRefundMinor
        );

        totalSoldQty += origQty;
        totalReturnedQty += retQty;
        totalRemainingQty += remQty;

        if (item.id) {
            itemsById[item.id] = {
                sold_qty: origQty,
                returned_qty: retQty,
                remaining_qty: remQty,
                original_line_total: fromMinor(origLineMinor),
                returned_amount: fromMinor(retLineMinor),
                remaining_refundable_amount: remQty > 0 ? fromMinor(remLineMinor) : 0
            };
        }
    }

    const effectiveRemainingRefundMinor = totalRemainingQty > 0 ? invoiceRemainingRefundMinor : 0;

    return {
        sold_qty: totalSoldQty,
        returned_qty: totalReturnedQty,
        remaining_qty: totalRemainingQty,
        original_refundable_amount: fromMinor(origGrandTotalMinor),
        returned_amount: fromMinor(cappedRefundedMinor),
        remaining_refundable_amount: fromMinor(effectiveRemainingRefundMinor),
        prior_credit_notes_count: creditNotes.length,
        is_fully_returned: totalSoldQty > 0 ? (totalRemainingQty <= 0 || effectiveRemainingRefundMinor <= 0) : false,
        items_by_id: itemsById
    };
}

const listInvoices = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const {
            page = 1,
            limit = 10,
            search = '',
            eligible_for_return = 'false'
        } = req.query;
        const parsedPage = Math.max(1, parseInt(page, 10) || 1);
        const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
        const offset = (parsedPage - 1) * parsedLimit;
        const eligibleForReturn = eligible_for_return === 'true' || eligible_for_return === true;

        const shop = await Shop.findByPk(shop_id);
        const { getPlanLimits } = require('../middleware/planMiddleware');
        const { historyMonths } = getPlanLimits(shop?.plan);

        let historyCutoff = null;
        if (historyMonths !== Infinity) {
            historyCutoff = new Date();
            historyCutoff.setMonth(historyCutoff.getMonth() - historyMonths);
        }

        const where = buildInvoiceSearchConditions({
            shop_id,
            search,
            historyCutoff,
            eligibleForReturn,
            sequelizeInstance: sequelize
        });

        const include = [
            { model: Customer, attributes: ['id', 'name', 'phone'], required: false },
            { model: InvoiceItem, as: 'items', separate: true, include: [Product] }
        ];

        const invoices = await Invoice.findAndCountAll({
            where,
            limit: parsedLimit,
            offset,
            order: [['created_at', 'DESC']],
            include,
            subQuery: false,
            distinct: true
        });

        let rows = invoices.rows;

        if (eligibleForReturn && rows.length > 0) {
            const invoiceIds = rows.map((inv) => inv.id);
            const creditNotes = await CreditNote.findAll({
                where: { shop_id, invoice_id: { [Op.in]: invoiceIds } },
                include: [{ model: CreditNoteItem, as: 'items' }]
            });
            const cnByInvoiceId = new Map();
            for (const cn of creditNotes) {
                const list = cnByInvoiceId.get(cn.invoice_id) || [];
                list.push(cn.get ? cn.get({ plain: true }) : cn);
                cnByInvoiceId.set(cn.invoice_id, list);
            }

            rows = rows.map((inv) => {
                const plain = inv.get ? inv.get({ plain: true }) : { ...inv };
                if (!plain.customer_name && plain.Customer?.name) {
                    plain.customer_name = plain.Customer.name;
                }
                if (!plain.customer_phone && plain.Customer?.phone) {
                    plain.customer_phone = plain.Customer.phone;
                }
                const decimals = (plain.currency || shop?.currency) === 'KWD' ? 3 : 2;
                const invCNs = cnByInvoiceId.get(plain.id) || [];
                plain.return_summary = summarizeInvoiceReturnEligibility(plain, invCNs, decimals);
                return plain;
            });
        }

        res.json({
            data: rows,
            meta: {
                total: invoices.count,
                page: parsedPage,
                limit: parsedLimit
            }
        });
    } catch (error) {
        console.error('List Invoices Error:', error);
        res.status(500).json({ error: 'Failed to fetch invoices' });
    }
};

const getInvoice = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { id } = req.params;

        const invoice = await Invoice.findOne({
            where: { id, shop_id },
            include: [
                {
                    model: InvoiceItem,
                    as: 'items',
                    include: [{ model: Product, attributes: ['name', 'barcode', 'selling_price'] }]
                },
                {
                    model: InvoiceRevision,
                    as: 'revisions',
                    required: false
                }
            ]
        });

        if (!invoice) {
            return res.status(404).json({ error: 'Invoice not found' });
        }

        res.json(invoice);
    } catch (error) {
        console.error('Get Invoice Error:', error);
        res.status(500).json({ error: 'Failed to fetch invoice' });
    }
};

const { generateInvoicePDF } = require('../services/pdfService');

const downloadInvoicePDF = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { id } = req.params;

        const invoice = await Invoice.findOne({
            where: { id, shop_id },
            include: [
                {
                    model: InvoiceItem,
                    as: 'items',
                    include: [{ model: Product, attributes: ['name'] }]
                }
            ]
        });

        if (!invoice) {
            return res.status(404).json({ error: 'Invoice not found' });
        }

        const shop = await Shop.findByPk(shop_id);
        const pdfBuffer = await generateInvoicePDF(invoice, shop);

        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="invoice-${invoice.invoice_number}.pdf"`,
            'Content-Length': pdfBuffer.length
        });

        res.send(pdfBuffer);
    } catch (error) {
        console.error('Download PDF Error:', error);
        res.status(500).json({ error: 'Failed to generate PDF' });
    }
};

const deleteInvoice = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const shop_id = req.user.shop_id;
        const user_id = req.user.id;
        const { id } = req.params;

        const invoice = await Invoice.findOne({
            where: { id, shop_id },
            include: [{ model: InvoiceItem, as: 'items' }],
            transaction: t
        });

        if (!invoice) {
            await t.rollback();
            return res.status(404).json({ error: 'Invoice not found' });
        }

        // Restore stock and log StockAdjustment
        for (const item of invoice.items) {
            if (item.product_id) {
                const product = await Product.findOne({
                    where: { id: item.product_id, shop_id },
                    include: [{ model: BundleItem, as: 'bundleItems' }],
                    transaction: t
                });

                if (product) {
                    if (product.is_bundle) {
                        for (const bundleItem of product.bundleItems) {
                            const component = await Product.findByPk(bundleItem.product_id, { transaction: t });
                            if (component) {
                                const restoreQty = bundleItem.quantity * item.quantity;
                                await component.update({
                                    stock_quantity: component.stock_quantity + restoreQty
                                }, { transaction: t });
                                await StockAdjustment.create({
                                    shop_id,
                                    product_id: component.id,
                                    quantity_change: restoreQty,
                                    type: 'add',
                                    reason: `Invoice #${invoice.invoice_number} deleted stock restoration`,
                                    adjusted_by: user_id
                                }, { transaction: t });
                            }
                        }
                    } else {
                        await product.update({
                            stock_quantity: product.stock_quantity + item.quantity
                        }, { transaction: t });
                        await StockAdjustment.create({
                            shop_id,
                            product_id: product.id,
                            quantity_change: item.quantity,
                            type: 'add',
                            reason: `Invoice #${invoice.invoice_number} deleted stock restoration`,
                            adjusted_by: user_id
                        }, { transaction: t });
                    }
                }
            }
        }

        await InvoiceItem.destroy({ where: { invoice_id: id }, transaction: t });
        await invoice.destroy({ transaction: t });

        await t.commit();
        res.json({ message: 'Invoice deleted successfully' });
    } catch (error) {
        await t.rollback();
        console.error('Delete Invoice Error:', error);
        res.status(500).json({ error: 'Failed to delete invoice' });
    }
};

const updatePayment = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { id } = req.params;
        const { amount } = req.body;

        if (!amount || amount <= 0) {
            return res.status(400).json({ error: 'Valid amount is required' });
        }

        const invoice = await Invoice.findOne({ where: { id, shop_id } });

        if (!invoice) {
            return res.status(404).json({ error: 'Invoice not found' });
        }

        if (parseFloat(invoice.due_amount) <= 0) {
            return res.status(400).json({ error: 'Invoice is already fully paid' });
        }

        const newPaidAmount = parseFloat(invoice.paid_amount) + parseFloat(amount);
        const newDueAmount = Math.max(0, parseFloat(invoice.grand_total) - newPaidAmount);
        const newStatus = newDueAmount <= 0 ? 'paid' : 'partial';

        await invoice.update({
            paid_amount: newPaidAmount,
            due_amount: newDueAmount,
            status: newStatus
        });

        res.json(invoice);
    } catch (error) {
        console.error('Update Payment Error:', error);
        res.status(500).json({ error: 'Failed to update payment' });
    }
};

const syncOfflineInvoices = async (req, res) => {
    try {
        const { offlineInvoices } = req.body;
        if (!Array.isArray(offlineInvoices) || offlineInvoices.length === 0) {
            return res.json({ synced: [], failed: [] });
        }

        const synced = [];
        const failed = [];

        for (const item of offlineInvoices) {
            try {
                const { error: schemaError, value: validatedBody } = invoiceSchema.validate(item?.data || {}, { stripUnknown: true });
                if (schemaError) {
                    failed.push({ client_id: item?.client_id, error: schemaError.details[0].message });
                    continue;
                }
                const reqMock = {
                    user: req.user,
                    body: validatedBody
                };
                let resultData = null;
                let statusCode = 200;
                const resMock = {
                    status: (code) => { statusCode = code; return resMock; },
                    json: (data) => { resultData = data; }
                };
                await createInvoice(reqMock, resMock);
                if (statusCode < 400 && resultData && !resultData.error) {
                    synced.push({ client_id: item.client_id, invoice: resultData });
                } else {
                    failed.push({ client_id: item.client_id, error: resultData?.error || 'Sync failed' });
                }
            } catch (err) {
                failed.push({ client_id: item.client_id, error: err.message });
            }
        }

        res.json({ synced, failed });
    } catch (error) {
        console.error('Sync Offline Invoices Error:', error);
        res.status(500).json({ error: 'Failed to sync offline invoices' });
    }
};

module.exports = {
    createInvoice,
    updateInvoice,
    listInvoices,
    getInvoice,
    downloadInvoicePDF,
    deleteInvoice,
    updatePayment,
    syncOfflineInvoices,
    invoiceSchema,
    parseInvoiceSearchTerm,
    buildInvoiceSearchConditions,
    summarizeInvoiceReturnEligibility
};
