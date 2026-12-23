const {
    Return,
    Product,
    BundleItem,
    StockAdjustment,
    Invoice,
    InvoiceItem,
    CreditNote,
    CreditNoteItem,
    Shop
} = require('../../../database/models');
const { sequelize } = require('../../../database/database');
const { Op } = require('sequelize');
const { toMinor, fromMinor, round } = require('../utils/invoiceCalculationEngine');

const listReturns = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const returns = await Return.findAll({
            where: { shop_id },
            include: [{ model: Product, as: 'product', attributes: ['id', 'name'] }],
            order: [['return_date', 'DESC']]
        });
        res.json(returns);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch returns' });
    }
};

const createReturn = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const shop_id = req.user.shop_id;
        const { product_id, quantity, reason, refund_amount, invoice_ref, return_date } = req.body;

        if (!product_id || !quantity) {
            await t.rollback();
            return res.status(400).json({ error: 'Product and quantity are required' });
        }

        const ret = await Return.create({
            shop_id,
            product_id,
            quantity: parseInt(quantity, 10),
            reason,
            refund_amount: parseFloat(refund_amount) || 0,
            invoice_ref,
            return_date: return_date || new Date().toISOString().split('T')[0]
        }, { transaction: t });

        // Restock product
        await Product.increment('stock_quantity', {
            by: parseInt(quantity, 10),
            where: { id: product_id, shop_id },
            transaction: t
        });

        await t.commit();
        res.status(201).json(ret);
    } catch (err) {
        await t.rollback();
        console.error(err);
        res.status(500).json({ error: 'Failed to create return' });
    }
};

// DELETE /api/returns/:id (Admin only)
const deleteReturn = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        if (req.user?.role !== 'admin') {
            await t.rollback();
            return res.status(403).json({ error: 'Forbidden: Only admins can delete returns' });
        }

        const shop_id = req.user.shop_id;
        const user_id = req.user.id;
        const { id } = req.params;

        const ret = await Return.findOne({ where: { id, shop_id }, transaction: t });
        if (!ret) {
            await t.rollback();
            return res.status(404).json({ error: 'Return record not found' });
        }

        const qty = parseInt(ret.quantity || 0, 10);
        if (ret.product_id && qty > 0) {
            const product = await Product.findOne({ where: { id: ret.product_id, shop_id }, transaction: t });
            if (product) {
                const currentStock = Number(product.stock_quantity || 0);
                const nextStock = Math.max(0, currentStock - qty);
                const deducted = currentStock - nextStock;
                await product.update({ stock_quantity: nextStock }, { transaction: t });
                if (deducted > 0) {
                    await StockAdjustment.create({
                        shop_id,
                        product_id: product.id,
                        quantity_change: -deducted,
                        type: 'remove',
                        reason: `Deleted legacy return${ret.invoice_ref ? ` (${ret.invoice_ref})` : ''}`,
                        adjusted_by: user_id
                    }, { transaction: t });
                }
            }
        }

        await ret.destroy({ transaction: t });
        await t.commit();
        res.json({ message: 'Return deleted successfully', id });
    } catch (err) {
        await t.rollback();
        console.error('deleteReturn error:', err);
        res.status(500).json({ error: 'Failed to delete return' });
    }
};

/**
 * Pure proportional snapshot reversal calculator for GST / VAT Credit Notes.
 * Uses integer minor-unit arithmetic and awards exact remainder on final return
 * so partial returns cumulatively equal 100% of the original line item.
 */
function computeCreditNoteLines({
    invoice,
    invoiceItems = [],
    existingCreditNotes = [],
    existingCreditNoteItems = [],
    returnRequests = [],
    decimals = 2,
    roundOffMode = 'none'
}) {
    if (!Array.isArray(returnRequests) || returnRequests.length === 0) {
        throw new Error('At least one return item is required');
    }

    const itemById = new Map(invoiceItems.map((it) => [it.id, it]));
    const prevByItemId = new Map();

    for (const cni of existingCreditNoteItems) {
        const prev = prevByItemId.get(cni.invoice_item_id) || {
            qty: 0,
            taxableMinor: 0,
            taxMinor: 0,
            cgstMinor: 0,
            sgstMinor: 0,
            igstMinor: 0,
            lineTotalMinor: 0
        };
        prev.qty += Number(cni.quantity || 0);
        prev.taxableMinor += toMinor(cni.taxable_amount || 0, decimals);
        prev.taxMinor += toMinor(cni.tax_amount || 0, decimals);
        prev.cgstMinor += toMinor(cni.cgst_amount || 0, decimals);
        prev.sgstMinor += toMinor(cni.sgst_amount || 0, decimals);
        prev.igstMinor += toMinor(cni.igst_amount || 0, decimals);
        prev.lineTotalMinor += toMinor(cni.line_total || 0, decimals);
        prevByItemId.set(cni.invoice_item_id, prev);
    }

    // Deduplicate requests targeting the same invoice_item_id
    const requestedQtyMap = new Map();
    for (const reqItem of returnRequests) {
        const id = reqItem.invoice_item_id;
        const qty = parseInt(reqItem.quantity, 10);
        if (!id || !Number.isInteger(qty) || qty <= 0) {
            throw new Error('Each return line requires a valid invoice_item_id and positive integer quantity');
        }
        requestedQtyMap.set(id, (requestedQtyMap.get(id) || 0) + qty);
    }

    const propMinor = (origMinor, prevMinor, returnQty, origQty, isFinal) => {
        if (origMinor <= 0) return 0;
        const remaining = Math.max(0, origMinor - prevMinor);
        if (isFinal) return remaining;
        const part = Math.round((origMinor * returnQty) / origQty);
        return Math.min(remaining, Math.max(0, part));
    };

    const computedLines = [];
    let taxableTotalMinor = 0;
    let cgstTotalMinor = 0;
    let sgstTotalMinor = 0;
    let igstTotalMinor = 0;
    let taxTotalMinor = 0;
    let linesSumTotalMinor = 0;

    for (const [invoiceItemId, returnQty] of requestedQtyMap.entries()) {
        const orig = itemById.get(invoiceItemId);
        if (!orig) {
            throw new Error(`Invoice item ${invoiceItemId} does not belong to invoice`);
        }
        const origQty = Number(orig.quantity || 0);
        const prev = prevByItemId.get(invoiceItemId) || {
            qty: 0, taxableMinor: 0, taxMinor: 0, cgstMinor: 0, sgstMinor: 0, igstMinor: 0, lineTotalMinor: 0
        };
        const remainingQty = origQty - prev.qty;
        if (returnQty > remainingQty) {
            throw new Error(`Return quantity (${returnQty}) exceeds remaining returnable quantity (${remainingQty}) for ${orig.item_name || 'item'}`);
        }

        const isFinalLineReturn = (prev.qty + returnQty) === origQty;
        const origTaxableMinor = toMinor(orig.taxable_amount || 0, decimals);
        const origCgstMinor = toMinor(orig.cgst_amount || 0, decimals);
        const origSgstMinor = toMinor(orig.sgst_amount || 0, decimals);
        const origIgstMinor = toMinor(orig.igst_amount || 0, decimals);
        const origTaxMinor = toMinor(orig.tax_amount || 0, decimals);
        const origLineTotalMinor = toMinor(orig.line_total || 0, decimals);

        const taxableMinor = propMinor(origTaxableMinor, prev.taxableMinor, returnQty, origQty, isFinalLineReturn);
        const cgstMinor = propMinor(origCgstMinor, prev.cgstMinor, returnQty, origQty, isFinalLineReturn);
        const sgstMinor = propMinor(origSgstMinor, prev.sgstMinor, returnQty, origQty, isFinalLineReturn);
        const igstMinor = propMinor(origIgstMinor, prev.igstMinor, returnQty, origQty, isFinalLineReturn);

        const hasGstSplit = (invoice.tax_mode === 'GST') || origCgstMinor > 0 || origSgstMinor > 0 || origIgstMinor > 0;
        const taxMinor = hasGstSplit
            ? (cgstMinor + sgstMinor + igstMinor)
            : propMinor(origTaxMinor, prev.taxMinor, returnQty, origQty, isFinalLineReturn);

        const lineTotalMinor = isFinalLineReturn
            ? Math.max(0, origLineTotalMinor - prev.lineTotalMinor)
            : (taxableMinor + taxMinor);

        taxableTotalMinor += taxableMinor;
        cgstTotalMinor += cgstMinor;
        sgstTotalMinor += sgstMinor;
        igstTotalMinor += igstMinor;
        taxTotalMinor += taxMinor;
        linesSumTotalMinor += lineTotalMinor;

        computedLines.push({
            invoice_item_id: orig.id,
            product_id: orig.product_id || null,
            item_name: orig.item_name || 'Item',
            sku: orig.sku || null,
            hsn_sac: orig.hsn_sac || null,
            unit: orig.unit || 'PCS',
            quantity: returnQty,
            unit_price: parseFloat(orig.entered_unit_price ?? orig.unit_price ?? 0),
            tax_pricing_mode: orig.tax_pricing_mode || 'exclusive',
            tax_rate: parseFloat(orig.tax_rate || 0),
            taxable_amount: fromMinor(taxableMinor, decimals),
            tax_amount: fromMinor(taxMinor, decimals),
            cgst_amount: fromMinor(cgstMinor, decimals),
            sgst_amount: fromMinor(sgstMinor, decimals),
            igst_amount: fromMinor(igstMinor, decimals),
            line_total: fromMinor(lineTotalMinor, decimals)
        });
    }

    // Check whether 100% of all invoice items are now returned
    const allItemsFullyReturned = invoiceItems.every((it) => {
        const prevQty = prevByItemId.get(it.id)?.qty || 0;
        const reqQty = requestedQtyMap.get(it.id) || 0;
        return (prevQty + reqQty) >= Number(it.quantity || 0);
    });

    const origGrandTotalMinor = Math.max(0, toMinor(invoice.grand_total || 0, decimals));
    const prevRefundedMinor = existingCreditNotes.reduce(
        (sum, cn) => sum + Math.max(0, toMinor(cn.total_refund || 0, decimals)),
        0
    );
    const maxRemainingRefundMinor = Math.max(0, origGrandTotalMinor - prevRefundedMinor);

    if (linesSumTotalMinor > 0 && maxRemainingRefundMinor <= 0) {
        throw new Error('Invoice has already been fully refunded');
    }

    const country = (invoice.country || 'AE').toUpperCase();
    let totalRefundMinor = Math.min(linesSumTotalMinor, maxRemainingRefundMinor);
    let roundOffMinor = totalRefundMinor - linesSumTotalMinor;

    if (country === 'IN' && roundOffMode === 'nearest') {
        if (allItemsFullyReturned) {
            totalRefundMinor = maxRemainingRefundMinor;
            roundOffMinor = totalRefundMinor - linesSumTotalMinor;
        } else {
            const rounded = Math.floor((linesSumTotalMinor + 50) / 100) * 100;
            totalRefundMinor = Math.min(rounded, maxRemainingRefundMinor);
            roundOffMinor = totalRefundMinor - linesSumTotalMinor;
        }
    }

    const vatTotalMinor = (invoice.tax_mode === 'VAT') ? taxTotalMinor : 0;

    return {
        items: computedLines,
        totals: {
            taxable_total: fromMinor(taxableTotalMinor, decimals),
            cgst_total: fromMinor(cgstTotalMinor, decimals),
            sgst_total: fromMinor(sgstTotalMinor, decimals),
            igst_total: fromMinor(igstTotalMinor, decimals),
            vat_total: fromMinor(vatTotalMinor, decimals),
            tax_total: fromMinor(taxTotalMinor, decimals),
            round_off: fromMinor(roundOffMinor, decimals),
            total_refund: fromMinor(totalRefundMinor, decimals)
        }
    };
}

// GET /api/credit-notes
const listCreditNotes = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { invoice_id } = req.query;
        const where = { shop_id };
        if (invoice_id) where.invoice_id = invoice_id;

        const creditNotes = await CreditNote.findAll({
            where,
            include: [
                { model: CreditNoteItem, as: 'items' },
                { model: Invoice, as: 'invoice', attributes: ['id', 'invoice_number', 'customer_name', 'customer_phone', 'grand_total', 'due_amount', 'status'] }
            ],
            order: [['created_at', 'DESC']]
        });

        res.json(creditNotes);
    } catch (err) {
        console.error('listCreditNotes error:', err);
        res.status(500).json({ error: 'Failed to fetch credit notes' });
    }
};

// GET /api/credit-notes/:id
const getCreditNote = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { id } = req.params;

        const creditNote = await CreditNote.findOne({
            where: { id, shop_id },
            include: [
                { model: CreditNoteItem, as: 'items' },
                { model: Invoice, as: 'invoice', include: [{ model: InvoiceItem, as: 'items' }] }
            ]
        });

        if (!creditNote) {
            return res.status(404).json({ error: 'Credit note not found' });
        }

        res.json(creditNote);
    } catch (err) {
        console.error('getCreditNote error:', err);
        res.status(500).json({ error: 'Failed to fetch credit note' });
    }
};

// POST /api/credit-notes
const createCreditNote = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const shop_id = req.user.shop_id;
        const user_id = req.user.id;
        const {
            invoice_id,
            idempotency_key,
            reason,
            return_date,
            refund_method = 'cash',
            items: returnRequests
        } = req.body;

        if (!invoice_id) {
            await t.rollback();
            return res.status(400).json({ error: 'invoice_id is required' });
        }

        if (idempotency_key) {
            const existing = await CreditNote.findOne({
                where: { shop_id, idempotency_key },
                include: [{ model: CreditNoteItem, as: 'items' }],
                transaction: t
            });
            if (existing) {
                await t.rollback();
                return res.status(200).json(existing);
            }
        }

        const invoice = await Invoice.findOne({
            where: { id: invoice_id, shop_id },
            include: [{ model: InvoiceItem, as: 'items' }],
            transaction: t
        });

        if (!invoice) {
            await t.rollback();
            return res.status(404).json({ error: 'Original invoice not found' });
        }

        if (invoice.status === 'void' || invoice.lifecycle_status === 'voided' || invoice.lifecycle_status === 'draft') {
            await t.rollback();
            return res.status(400).json({ error: 'Cannot issue credit note against a voided or draft invoice' });
        }

        const shop = await Shop.findByPk(shop_id, { transaction: t });
        const priorCreditNotes = await CreditNote.findAll({
            where: { invoice_id, shop_id },
            include: [{ model: CreditNoteItem, as: 'items' }],
            transaction: t
        });
        const priorItems = priorCreditNotes.flatMap((cn) => cn.items || []);

        const country = (invoice.country || shop?.country || 'AE').toUpperCase();
        const decimals = (invoice.currency || shop?.currency) === 'KWD' ? 3 : 2;
        const roundOffMode = shop?.round_off_mode || (country === 'IN' ? 'nearest' : 'none');

        let computed;
        try {
            computed = computeCreditNoteLines({
                invoice,
                invoiceItems: invoice.items || [],
                existingCreditNotes: priorCreditNotes,
                existingCreditNoteItems: priorItems,
                returnRequests,
                decimals,
                roundOffMode
            });
        } catch (calcErr) {
            await t.rollback();
            return res.status(400).json({ error: calcErr.message });
        }

        // Validate due adjustment does not exceed remaining due balance
        if (refund_method === 'due_adjustment') {
            const currentDue = parseFloat(invoice.due_amount || 0);
            if (currentDue <= 0) {
                await t.rollback();
                return res.status(400).json({ error: 'Invoice has no pending due amount to adjust' });
            }
            if (computed.totals.total_refund > currentDue + 0.01) {
                await t.rollback();
                return res.status(400).json({
                    error: `Credit amount (${computed.totals.total_refund}) exceeds remaining invoice due balance (${currentDue.toFixed(decimals)})`
                });
            }
        }

        // Sequential credit note number per shop (max existing suffix + 1 to avoid collisions after deletions)
        const existingNumbers = await CreditNote.findAll({
            where: { shop_id },
            attributes: ['credit_note_number'],
            transaction: t
        });
        let maxSeq = existingNumbers.length;
        for (const row of existingNumbers) {
            const match = String(row.credit_note_number || '').match(/(\d+)$/);
            if (match) {
                const seq = parseInt(match[1], 10);
                if (seq > maxSeq) maxSeq = seq;
            }
        }
        const credit_note_number = `CN-${String(maxSeq + 1).padStart(4, '0')}`;

        const creditNote = await CreditNote.create({
            shop_id,
            invoice_id: invoice.id,
            credit_note_number,
            idempotency_key: idempotency_key || null,
            return_date: return_date || new Date().toISOString().split('T')[0],
            reason: reason ? String(reason).trim() : null,
            country,
            currency: invoice.currency || shop?.currency || 'AED',
            tax_mode: invoice.tax_mode || (country === 'IN' ? 'GST' : (country === 'AE' ? 'VAT' : 'NONE')),
            place_of_supply_state: invoice.place_of_supply_state || null,
            place_of_supply_code: invoice.place_of_supply_code || null,
            taxable_total: computed.totals.taxable_total,
            tax_total: computed.totals.tax_total,
            cgst_total: computed.totals.cgst_total,
            sgst_total: computed.totals.sgst_total,
            igst_total: computed.totals.igst_total,
            vat_total: computed.totals.vat_total,
            round_off: computed.totals.round_off,
            total_refund: computed.totals.total_refund,
            refund_method,
            created_by: user_id
        }, { transaction: t });

        await CreditNoteItem.bulkCreate(
            computed.items.map((item) => ({ ...item, credit_note_id: creditNote.id })),
            { transaction: t }
        );

        // Restore stock + log StockAdjustments (supporting bundle decomposition)
        for (const item of computed.items) {
            if (!item.product_id) continue;
            const product = await Product.findOne({ where: { id: item.product_id, shop_id }, transaction: t });
            if (!product) continue;

            if (product.is_bundle) {
                const components = await BundleItem.findAll({ where: { bundle_id: product.id }, transaction: t });
                for (const comp of components) {
                    const restoreQty = Number(comp.quantity || 1) * item.quantity;
                    await Product.increment('stock_quantity', {
                        by: restoreQty,
                        where: { id: comp.product_id, shop_id },
                        transaction: t
                    });
                    await StockAdjustment.create({
                        shop_id,
                        product_id: comp.product_id,
                        quantity_change: restoreQty,
                        type: 'add',
                        reason: `${credit_note_number} bundle return from Invoice #${invoice.invoice_number}`,
                        adjusted_by: user_id
                    }, { transaction: t });
                }
            } else {
                await product.increment('stock_quantity', { by: item.quantity, transaction: t });
                await StockAdjustment.create({
                    shop_id,
                    product_id: product.id,
                    quantity_change: item.quantity,
                    type: 'add',
                    reason: `${credit_note_number} return from Invoice #${invoice.invoice_number}`,
                    adjusted_by: user_id
                }, { transaction: t });
            }
        }

        // Adjust invoice due balance when refund_method === 'due_adjustment'
        if (refund_method === 'due_adjustment') {
            const newDue = Math.max(0, round(parseFloat(invoice.due_amount || 0) - computed.totals.total_refund, decimals));
            await invoice.update({
                due_amount: newDue,
                status: newDue <= 0 ? 'paid' : invoice.status
            }, { transaction: t });
        }

        await t.commit();

        const created = await CreditNote.findOne({
            where: { id: creditNote.id },
            include: [
                { model: CreditNoteItem, as: 'items' },
                { model: Invoice, as: 'invoice', attributes: ['id', 'invoice_number', 'customer_name', 'customer_phone', 'grand_total', 'due_amount', 'status'] }
            ]
        });

        res.status(201).json(created);
    } catch (err) {
        await t.rollback();
        console.error('createCreditNote error:', err);
        res.status(500).json({ error: 'Failed to issue credit note' });
    }
};

// DELETE /api/credit-notes/:id (Admin only)
const deleteCreditNote = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        if (req.user?.role !== 'admin') {
            await t.rollback();
            return res.status(403).json({ error: 'Forbidden: Only admins can delete credit notes' });
        }

        const shop_id = req.user.shop_id;
        const user_id = req.user.id;
        const { id } = req.params;

        const creditNote = await CreditNote.findOne({
            where: { id, shop_id },
            include: [
                { model: CreditNoteItem, as: 'items' },
                { model: Invoice, as: 'invoice' }
            ],
            transaction: t
        });

        if (!creditNote) {
            await t.rollback();
            return res.status(404).json({ error: 'Credit note not found' });
        }

        // Reverse stock restoration performed when the Credit Note was issued
        for (const item of creditNote.items || []) {
            if (!item.product_id) continue;
            const product = await Product.findOne({ where: { id: item.product_id, shop_id }, transaction: t });
            if (!product) continue;

            if (product.is_bundle) {
                const components = await BundleItem.findAll({ where: { bundle_id: product.id }, transaction: t });
                for (const comp of components) {
                    const targetProd = await Product.findOne({ where: { id: comp.product_id, shop_id }, transaction: t });
                    if (!targetProd) continue;
                    const deductQty = Number(comp.quantity || 1) * Number(item.quantity || 0);
                    const currentStock = Number(targetProd.stock_quantity || 0);
                    const nextStock = Math.max(0, currentStock - deductQty);
                    const actualDeduct = currentStock - nextStock;
                    await targetProd.update({ stock_quantity: nextStock }, { transaction: t });
                    if (actualDeduct > 0) {
                        await StockAdjustment.create({
                            shop_id,
                            product_id: targetProd.id,
                            quantity_change: -actualDeduct,
                            type: 'remove',
                            reason: `Deleted ${creditNote.credit_note_number} bundle return reversal`,
                            adjusted_by: user_id
                        }, { transaction: t });
                    }
                }
            } else {
                const deductQty = Number(item.quantity || 0);
                const currentStock = Number(product.stock_quantity || 0);
                const nextStock = Math.max(0, currentStock - deductQty);
                const actualDeduct = currentStock - nextStock;
                await product.update({ stock_quantity: nextStock }, { transaction: t });
                if (actualDeduct > 0) {
                    await StockAdjustment.create({
                        shop_id,
                        product_id: product.id,
                        quantity_change: -actualDeduct,
                        type: 'remove',
                        reason: `Deleted ${creditNote.credit_note_number} return reversal`,
                        adjusted_by: user_id
                    }, { transaction: t });
                }
            }
        }

        // Restore invoice due balance if this Credit Note adjusted due_amount
        if (creditNote.refund_method === 'due_adjustment' && creditNote.invoice) {
            const invDecimals = creditNote.currency === 'KWD' ? 3 : 2;
            const grandTotal = parseFloat(creditNote.invoice.grand_total || 0);
            const paidAmount = parseFloat(creditNote.invoice.paid_amount || 0);
            const currentDue = parseFloat(creditNote.invoice.due_amount || 0);
            const maxRestorableDue = Math.max(0, round(grandTotal - paidAmount, invDecimals));
            const restoredDue = Math.min(
                maxRestorableDue > 0 ? maxRestorableDue : grandTotal,
                round(currentDue + parseFloat(creditNote.total_refund || 0), invDecimals)
            );
            const newStatus = restoredDue <= 0 ? 'paid' : (paidAmount > 0 ? 'partial' : 'unpaid');
            await creditNote.invoice.update({
                due_amount: restoredDue,
                status: newStatus
            }, { transaction: t });
        }

        await CreditNoteItem.destroy({ where: { credit_note_id: id }, transaction: t });
        await creditNote.destroy({ transaction: t });

        await t.commit();
        res.json({ message: 'Credit note deleted successfully', id });
    } catch (err) {
        await t.rollback();
        console.error('deleteCreditNote error:', err);
        res.status(500).json({ error: 'Failed to delete credit note' });
    }
};

// GET /api/credit-notes/:id/pdf
const downloadCreditNotePDF = async (req, res) => {
    try {
        const { generateInvoicePDF } = require('../services/pdfService');
        const shop_id = req.user.shop_id;
        const { id } = req.params;

        const creditNote = await CreditNote.findOne({
            where: { id, shop_id },
            include: [
                { model: CreditNoteItem, as: 'items' },
                { model: Invoice, as: 'invoice' }
            ]
        });

        if (!creditNote) {
            return res.status(404).json({ error: 'Credit note not found' });
        }

        const shop = await Shop.findByPk(shop_id);
        const orig = creditNote.invoice ? creditNote.invoice.toJSON() : {};
        const cn = creditNote.toJSON();

        const virtualInvoice = {
            ...orig,
            id: cn.id,
            _isPersisted: true,
            calculation_version: 2,
            invoice_type: 'credit_note',
            is_credit_note: true,
            credit_note_number: cn.credit_note_number,
            original_invoice_number: orig.invoice_number,
            date: cn.return_date || cn.created_at,
            country: cn.country,
            currency: cn.currency,
            tax_mode: cn.tax_mode,
            place_of_supply_state: cn.place_of_supply_state,
            place_of_supply_code: cn.place_of_supply_code,
            subtotal: cn.taxable_total,
            taxable_total: cn.taxable_total,
            item_discount_total: 0,
            tax_total: cn.tax_total,
            cgst_total: cn.cgst_total,
            sgst_total: cn.sgst_total,
            igst_total: cn.igst_total,
            round_off: cn.round_off,
            grand_total: cn.total_refund,
            discount: 0,
            paid_amount: cn.total_refund,
            due_amount: 0,
            payment_method: cn.refund_method || 'cash',
            notes: cn.reason ? `Reason: ${cn.reason}` : orig.notes,
            items: (cn.items || []).map((item) => ({
                ...item,
                entered_unit_price: item.unit_price,
                discount: 0
            }))
        };

        const pdfBuffer = await generateInvoicePDF(virtualInvoice, shop ? shop.toJSON() : {});
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename=${cn.credit_note_number}.pdf`);
        res.send(pdfBuffer);
    } catch (err) {
        console.error('downloadCreditNotePDF error:', err);
        res.status(500).json({ error: err.message || 'Failed to generate credit note PDF' });
    }
};

module.exports = {
    listReturns,
    createReturn,
    deleteReturn,
    listCreditNotes,
    getCreditNote,
    createCreditNote,
    deleteCreditNote,
    downloadCreditNotePDF,
    computeCreditNoteLines
};
