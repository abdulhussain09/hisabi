#!/usr/bin/env node
/**
 * Safe Existing Demo Account Backup & Reconciliation Script
 *
 * Modes:
 *   node src/scripts/reconcileDemoAccount.js               (Backup + dry-run inspection; zero mutations)
 *   node src/scripts/reconcileDemoAccount.js --backup-only (Backup only)
 *   node src/scripts/reconcileDemoAccount.js --apply-approved [--reset-prices] [--out=...]
 *
 * Safeguards:
 * - Never auto-deletes products with invoice, credit note, return, purchase, or stock adjustment history.
 * - Preserves all historical invoices, credit notes, and snapshots.
 * - Requires explicit --apply-approved flag before mutating DB records.
 */

const fs = require('fs');
const path = require('path');
const { Op } = require('sequelize');
const { sequelize } = require('../../../database/database');
const {
    Shop, User, Category, Product, Invoice, InvoiceItem,
    Customer, CreditNote, CreditNoteItem, StockAdjustment,
    PurchaseOrderItem, Return
} = require('../../../database/models');
const { DEMO_PRODUCTS, DEMO_PRODUCT_KEYS, DEMO_DEFAULT_USERNAME, DEMO_DEFAULT_SHOP_NAME } = require('../config/demoCatalog');
const { provisionDemoCatalog } = require('../services/demoService');

async function inspectDemoState() {
    const users = await User.findAll({
        where: { [Op.or]: [{ is_demo: true }, { username: DEMO_DEFAULT_USERNAME }] },
        raw: true
    });
    const shopIds = Array.from(new Set(users.map((u) => u.shop_id).filter(Boolean)));
    const shops = await Shop.findAll({
        where: {
            [Op.or]: [
                { is_demo: true },
                { name: DEMO_DEFAULT_SHOP_NAME },
                ...(shopIds.length ? [{ id: { [Op.in]: shopIds } }] : [])
            ]
        },
        raw: true
    });

    const reports = [];
    for (const shop of shops) {
        const [
            shopUsers,
            categories,
            products,
            invoices,
            customers,
            creditNotes,
            stockAdjustments
        ] = await Promise.all([
            User.findAll({ where: { shop_id: shop.id }, attributes: { exclude: ['password_hash'] }, raw: true }),
            Category.findAll({ where: { shop_id: shop.id }, raw: true }),
            Product.findAll({ where: { shop_id: shop.id }, raw: true }),
            Invoice.findAll({ where: { shop_id: shop.id }, order: [['invoice_number', 'ASC']], raw: true }),
            Customer.findAll({ where: { shop_id: shop.id }, raw: true }),
            CreditNote.findAll({ where: { shop_id: shop.id }, raw: true }),
            StockAdjustment.findAll({ where: { shop_id: shop.id }, raw: true })
        ]);

        const invoiceIds = invoices.map((i) => i.id);
        const cnIds = creditNotes.map((c) => c.id);
        const [invoiceItems, creditNoteItems] = await Promise.all([
            invoiceIds.length ? InvoiceItem.findAll({ where: { invoice_id: { [Op.in]: invoiceIds } }, raw: true }) : [],
            cnIds.length ? CreditNoteItem.findAll({ where: { credit_note_id: { [Op.in]: cnIds } }, raw: true }) : []
        ]);

        const productIds = products.map((p) => p.id);
        const [poItems, returnsRows] = await Promise.all([
            productIds.length ? PurchaseOrderItem.findAll({ attributes: ['product_id'], where: { product_id: { [Op.in]: productIds } }, raw: true }) : [],
            Return.findAll({ attributes: ['product_id'], where: { shop_id: shop.id }, raw: true })
        ]);
        const poItemsCount = poItems.length;
        const returnsCount = returnsRows.length;

        // Classify products
        const linkedProductIds = new Set([
            ...invoiceItems.map((ii) => ii.product_id).filter(Boolean),
            ...creditNoteItems.map((ci) => ci.product_id).filter(Boolean),
            ...stockAdjustments.map((sa) => sa.product_id).filter(Boolean),
            ...poItems.map((pi) => pi.product_id).filter(Boolean),
            ...returnsRows.map((rr) => rr.product_id).filter(Boolean)
        ]);

        const matchingCatalogProducts = products.filter(
            (p) => p.demo_catalog_key && DEMO_PRODUCT_KEYS.includes(p.demo_catalog_key)
        );
        const nonCatalogWithHistory = products.filter(
            (p) => (!p.demo_catalog_key || !DEMO_PRODUCT_KEYS.includes(p.demo_catalog_key)) && linkedProductIds.has(p.id)
        );
        const nonCatalogWithoutHistory = products.filter(
            (p) => (!p.demo_catalog_key || !DEMO_PRODUCT_KEYS.includes(p.demo_catalog_key)) && !linkedProductIds.has(p.id)
        );

        reports.push({
            shop,
            backup: {
                shop,
                users: shopUsers,
                categories,
                products,
                invoices,
                invoice_items: invoiceItems,
                customers,
                credit_notes: creditNotes,
                credit_note_items: creditNoteItems,
                stock_adjustments: stockAdjustments
            },
            reconciliation: {
                invoiceCount: invoices.length,
                recordedDemoInvoicesUsed: shop.demo_invoices_used || 0,
                recommendedDemoInvoicesUsed: Math.max(Number(shop.demo_invoices_used || 0), invoices.length),
                matchingCatalogCount: matchingCatalogProducts.length,
                missingCatalogKeys: DEMO_PRODUCTS
                    .filter((cfg) => !matchingCatalogProducts.some((p) => p.demo_catalog_key === cfg.demo_catalog_key))
                    .map((cfg) => cfg.demo_catalog_key),
                nonCatalogWithHistory: nonCatalogWithHistory.map((p) => ({ id: p.id, name: p.name, sku: p.sku, stock: p.stock_quantity })),
                nonCatalogWithoutHistory: nonCatalogWithoutHistory.map((p) => ({ id: p.id, name: p.name, sku: p.sku, stock: p.stock_quantity })),
                poItemsCount,
                returnsCount
            }
        });
    }

    return reports;
}

async function runCli() {
    const args = process.argv.slice(2);
    const applyApproved = args.includes('--apply-approved');
    const resetPrices = args.includes('--reset-prices');
    const backupOnly = args.includes('--backup-only');
    const outArg = args.find((a) => a.startsWith('--out='));

    await sequelize.authenticate();
    const reports = await inspectDemoState();

    const backupDir = path.resolve(__dirname, '../../backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const outFile = outArg
        ? path.resolve(outArg.slice('--out='.length))
        : path.join(backupDir, `demo-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);

    const payload = {
        generated_at: new Date().toISOString(),
        shops_found: reports.length,
        data: reports.map((r) => r.backup)
    };
    fs.writeFileSync(outFile, JSON.stringify(payload, null, 2), 'utf8');

    // Verify written backup parses cleanly
    const verified = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    console.log(`[Backup] Verified snapshot written to ${outFile} (${verified.shops_found} demo shop(s)).`);

    for (const r of reports) {
        console.log(`[Audit] Shop ${r.shop.id} (${r.shop.name}):`, JSON.stringify(r.reconciliation, null, 2));
    }

    if (backupOnly || !applyApproved) {
        console.log('[Reconcile] Dry-run complete. No database changes made. Pass --apply-approved after reviewing the audit.');
        await sequelize.close();
        return;
    }

    // Explicitly approved reconciliation: mark demo flags, sync usage counter, provision 7 items cleanly
    // without deleting historical invoice-linked products.
    await sequelize.transaction(async (t) => {
        for (const r of reports) {
            const shop = await Shop.findByPk(r.shop.id, { lock: t.LOCK.UPDATE, transaction: t });
            if (!shop) continue;

            const syncedUsed = Math.max(Number(shop.demo_invoices_used || 0), r.reconciliation.invoiceCount);
            await shop.update({
                is_demo: true,
                demo_invoices_used: syncedUsed,
                demo_invoice_limit: shop.demo_invoice_limit || 10
            }, { transaction: t });

            await User.update(
                { is_demo: true },
                { where: { shop_id: shop.id, [Op.or]: [{ is_demo: true }, { username: DEMO_DEFAULT_USERNAME }] }, transaction: t }
            );

            await provisionDemoCatalog(shop.id, { resetPrices, country: shop.country, transaction: t });
        }
    });

    console.log('[Reconcile] Approved demo reconciliation complete. Historical products & invoices preserved.');
    await sequelize.close();
}

if (require.main === module) {
    runCli().catch(async (err) => {
        console.error('Demo reconciliation error:', err);
        try { await sequelize.close(); } catch { /* ignore */ }
        process.exit(1);
    });
}

module.exports = { inspectDemoState };
