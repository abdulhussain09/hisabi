const { sequelize } = require('../../../database/database');
const {
    Shop, Product, Invoice, InvoiceItem, Expense, Category,
    CreditNote, CreditNoteItem, Return
} = require('../../../database/models');
const { Op } = require('sequelize');
const { toMinor, fromMinor } = require('../utils/invoiceCalculationEngine');
const { getCountryConfig } = require('../config/countryConfig');
const {
    FINALIZED_INVOICE_WHERE,
    toZonedHour,
    resolveReportPeriod,
    aggregatePeriodFinancials
} = require('../utils/reportDateUtils');

async function loadShopPeriodAnalyticsData(shop_id, query = {}, defaultDays = 30, includeProductCategory = false) {
    const shop = await Shop.findByPk(shop_id);
    const currency = shop?.currency || 'AED';
    const decimals = currency === 'KWD' ? 3 : 2;
    const period = resolveReportPeriod({
        startDate: query.startDate,
        endDate: query.endDate,
        date: query.date,
        timeZone: query.timeZone,
        tzOffset: query.tzOffset,
        defaultDays
    });

    const itemProductInclude = includeProductCategory
        ? [{ model: Product, attributes: ['id', 'name', 'category_id'], include: [{ model: Category, attributes: ['id', 'name'] }] }]
        : [{ model: Product, attributes: ['id', 'name'] }];

    const [invoices, creditNotes, expenses, legacyReturns, lowStockCount] = await Promise.all([
        Invoice.findAll({
            where: {
                shop_id,
                ...FINALIZED_INVOICE_WHERE(Op),
                date: { [Op.between]: [period.startInstant, period.endInstant] }
            },
            include: [{ model: InvoiceItem, as: 'items', include: itemProductInclude }]
        }),
        CreditNote.findAll({
            where: {
                shop_id,
                return_date: { [Op.between]: [period.startStr, period.endStr] }
            },
            include: [
                { model: Invoice, as: 'invoice', attributes: ['id', 'customer_name'] },
                {
                    model: CreditNoteItem,
                    as: 'items',
                    include: [
                        { model: InvoiceItem, as: 'invoiceItem', attributes: ['id', 'cost_price'] },
                        ...(includeProductCategory
                            ? [{ model: Product, as: 'product', attributes: ['id', 'name', 'category_id'], include: [{ model: Category, attributes: ['id', 'name'] }] }]
                            : [])
                    ]
                }
            ]
        }),
        Expense.findAll({
            where: {
                shop_id,
                expense_date: { [Op.between]: [period.startStr, period.endStr] }
            }
        }),
        Return.findAll({
            where: {
                shop_id,
                return_date: { [Op.between]: [period.startStr, period.endStr] }
            }
        }),
        Product.count({
            where: { shop_id, stock_quantity: { [Op.lte]: 5 } }
        })
    ]);

    return { shop, currency, decimals, period, invoices, creditNotes, expenses, legacyReturns, lowStockCount };
}

const getDashboardStats = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const shop = await Shop.findByPk(shop_id);
        const decimals = (shop?.currency || 'AED') === 'KWD' ? 3 : 2;
        const todayStr = resolveReportPeriod({
            timeZone: req.query.timeZone,
            tzOffset: req.query.tzOffset,
            defaultDays: 1
        }).endStr;
        const todayBounds = resolveReportPeriod({
            date: todayStr,
            timeZone: req.query.timeZone,
            tzOffset: req.query.tzOffset
        });

        const [grossRevenue, cnTotalRefunds, lowStockCount, todaySalesGross, todayCnRefunds] = await Promise.all([
            Invoice.sum('grand_total', { where: { shop_id, ...FINALIZED_INVOICE_WHERE(Op) } }),
            CreditNote.sum('total_refund', { where: { shop_id } }),
            Product.count({ where: { shop_id, stock_quantity: { [Op.lte]: 2 } } }),
            Invoice.sum('grand_total', {
                where: { shop_id, ...FINALIZED_INVOICE_WHERE(Op), date: { [Op.between]: [todayBounds.startInstant, todayBounds.endInstant] } }
            }),
            CreditNote.sum('total_refund', { where: { shop_id, return_date: todayStr } })
        ]);

        const totalRevenue = fromMinor(toMinor(grossRevenue || 0, decimals) - toMinor(cnTotalRefunds || 0, decimals), decimals);
        const todaySales = fromMinor(toMinor(todaySalesGross || 0, decimals) - toMinor(todayCnRefunds || 0, decimals), decimals);

        res.json({ totalRevenue, lowStockCount: lowStockCount || 0, todaySales });
    } catch (error) {
        console.error('Stats Error:', error);
        res.status(500).json({ error: 'Failed to fetch stats' });
    }
};

const getFullDashboardStats = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const shop = await Shop.findByPk(shop_id);
        const decimals = (shop?.currency || 'AED') === 'KWD' ? 3 : 2;
        const todayBounds = resolveReportPeriod({
            timeZone: req.query.timeZone,
            tzOffset: req.query.tzOffset,
            defaultDays: 1
        });

        const [todaySalesGross, todayCnRefunds, totalInvoices, lowStockCount, todayExpenses, totalProducts, invoices, creditNotes] = await Promise.all([
            Invoice.sum('grand_total', {
                where: { shop_id, ...FINALIZED_INVOICE_WHERE(Op), date: { [Op.between]: [todayBounds.startInstant, todayBounds.endInstant] } }
            }),
            CreditNote.sum('total_refund', { where: { shop_id, return_date: todayBounds.endStr } }),
            Invoice.count({ where: { shop_id, ...FINALIZED_INVOICE_WHERE(Op) } }),
            Product.count({ where: { shop_id, stock_quantity: { [Op.lte]: 5 } } }),
            Expense.sum('amount', { where: { shop_id, expense_date: todayBounds.endStr } }),
            Product.count({ where: { shop_id } }),
            Invoice.findAll({
                where: { shop_id, ...FINALIZED_INVOICE_WHERE(Op) },
                include: [{ model: InvoiceItem, as: 'items', include: [Product] }]
            }),
            CreditNote.findAll({
                where: { shop_id },
                include: [{ model: CreditNoteItem, as: 'items' }]
            })
        ]);

        const productMap = {};
        invoices.forEach(inv => {
            (inv.items || []).forEach(item => {
                const id = item.product_id || item.item_name || 'custom';
                if (!productMap[id]) productMap[id] = { name: item.item_name || item.Product?.name || 'Unknown', revenueMinor: 0, quantity: 0 };
                productMap[id].revenueMinor += toMinor(item.line_total || 0, decimals);
                productMap[id].quantity += Number(item.quantity || 0);
            });
        });
        creditNotes.forEach(cn => {
            (cn.items || []).forEach(cnItem => {
                const id = cnItem.product_id || cnItem.item_name || 'custom';
                if (productMap[id]) {
                    productMap[id].revenueMinor -= toMinor(cnItem.line_total || 0, decimals);
                    productMap[id].quantity -= Number(cnItem.quantity || 0);
                }
            });
        });

        const topProducts = Object.values(productMap)
            .filter(p => p.quantity > 0 || p.revenueMinor > 0)
            .map(p => ({ name: p.name, quantity: p.quantity, revenue: fromMinor(p.revenueMinor, decimals) }))
            .sort((a, b) => b.revenue - a.revenue)
            .slice(0, 5);

        const todayRevenue = fromMinor(toMinor(todaySalesGross || 0, decimals) - toMinor(todayCnRefunds || 0, decimals), decimals);

        res.json({
            todayRevenue,
            totalInvoices: totalInvoices || 0,
            lowStockCount: lowStockCount || 0,
            todayExpenses: todayExpenses || 0,
            totalProducts: totalProducts || 0,
            topProducts
        });
    } catch (error) {
        console.error('Full Stats Error [shop_id:' + req.user?.shop_id + ']:', error);
        res.status(500).json({ error: 'Failed to fetch dashboard stats', details: error.message });
    }
};

const getDailySales = async (req, res) => {
    try {
        const { decimals, period, invoices, creditNotes, expenses, legacyReturns, lowStockCount } =
            await loadShopPeriodAnalyticsData(req.user.shop_id, req.query, 1, false);

        const agg = aggregatePeriodFinancials({
            invoices,
            creditNotes,
            expenses,
            legacyReturns,
            days: period.days,
            timeZone: period.timeZone,
            tzOffset: period.tzOffset,
            decimals
        });

        res.json({
            date: period.startStr,
            endDate: period.endStr,
            totalSales: agg.totals.netSales,
            grossSales: agg.totals.grossSales,
            totalRefunds: agg.totals.creditNoteRefunds,
            legacyReturnRefunds: agg.totals.legacyReturnRefunds,
            invoiceCount: agg.totals.invoiceCount,
            creditNoteCount: agg.totals.creditNoteCount,
            legacyReturnCount: agg.totals.legacyReturnCount,
            lowStockCount,
            breakdown: agg.breakdown
        });
    } catch (error) {
        console.error('Daily Sales Error:', error);
        res.status(500).json({ error: 'Failed to fetch daily sales' });
    }
};

const getProfitAnalysis = async (req, res) => {
    try {
        const { decimals, period, invoices, creditNotes, expenses, legacyReturns, lowStockCount } =
            await loadShopPeriodAnalyticsData(req.user.shop_id, req.query, 30, true);

        const agg = aggregatePeriodFinancials({
            invoices,
            creditNotes,
            expenses,
            legacyReturns,
            days: period.days,
            timeZone: period.timeZone,
            tzOffset: period.tzOffset,
            decimals
        });

        // Compute best category directly net of Credit Notes so Business Summary never relies on mocks
        const catMap = {};
        for (const inv of invoices) {
            for (const item of inv.items || []) {
                const catName = item.Product?.Category?.name || 'Uncategorized';
                catMap[catName] = (catMap[catName] || 0) + toMinor(item.line_total || 0, decimals);
            }
        }
        for (const cn of creditNotes) {
            for (const cnItem of cn.items || []) {
                const catName = cnItem.product?.Category?.name || 'Uncategorized';
                catMap[catName] = (catMap[catName] || 0) - toMinor(cnItem.line_total || 0, decimals);
            }
        }
        const sortedCategories = Object.entries(catMap)
            .map(([name, revMinor]) => ({ name, revenue: fromMinor(revMinor, decimals) }))
            .filter((c) => c.revenue > 0)
            .sort((a, b) => b.revenue - a.revenue);

        res.json({
            grossSales: agg.totals.grossSales,
            creditNoteRefunds: agg.totals.creditNoteRefunds,
            legacyReturnRefunds: agg.totals.legacyReturnRefunds,
            netSales: agg.totals.netSales,
            grossRevenue: agg.totals.grossRevenue,
            creditNoteRevenueReversal: agg.totals.creditNoteRevenueReversal,
            totalRevenue: agg.totals.netRevenue,
            grossCost: agg.totals.grossCogs,
            returnedCost: agg.totals.returnedCogs,
            totalCost: agg.totals.netCogs,
            grossProfit: agg.totals.grossProfit,
            grossMargin: agg.totals.grossMargin,
            totalExpenses: agg.totals.totalExpenses,
            totalProfit: agg.totals.netProfit,
            margin: agg.totals.profitMargin,
            totalDue: agg.totals.totalDue,
            invoiceCount: agg.totals.invoiceCount,
            creditNoteCount: agg.totals.creditNoteCount,
            legacyReturnCount: agg.totals.legacyReturnCount,
            lowStockCount,
            bestCategory: sortedCategories[0]?.name || null
        });
    } catch (error) {
        console.error('Profit Analysis Error:', error);
        res.status(500).json({ error: 'Failed to fetch profit analysis' });
    }
};

const getTrendData = async (req, res) => {
    try {
        const { decimals, period, invoices, creditNotes, expenses, legacyReturns } =
            await loadShopPeriodAnalyticsData(req.user.shop_id, req.query, 30, false);

        const agg = aggregatePeriodFinancials({
            invoices,
            creditNotes,
            expenses,
            legacyReturns,
            days: period.days,
            timeZone: period.timeZone,
            tzOffset: period.tzOffset,
            decimals
        });

        // Decision 2: Keep GET /api/reports/trend array-compatible across the full daily range,
        // with hasActivity on each daily record so charts render the full timeline while
        // Financial Log filters cleanly to meaningful activity only.
        res.json(agg.dailySeries);
    } catch (error) {
        console.error('Trend Data Error:', error);
        res.status(500).json({ error: 'Failed to fetch trend data' });
    }
};

const getAdvancedAnalytics = async (req, res) => {
    try {
        const { decimals, period, invoices, creditNotes } =
            await loadShopPeriodAnalyticsData(req.user.shop_id, req.query, 30, true);

        const categoryMap = {};
        const hourMap = {};
        const customerMap = {};

        for (const inv of invoices) {
            const hour = toZonedHour(inv.date || inv.created_at, period.timeZone, period.tzOffset);
            if (!hourMap[hour]) hourMap[hour] = { hour, count: 0, revenueMinor: 0 };
            hourMap[hour].count += 1;
            hourMap[hour].revenueMinor += toMinor(inv.grand_total || 0, decimals);

            const custName = inv.customer_name && String(inv.customer_name).trim() ? String(inv.customer_name).trim() : null;
            if (custName) {
                if (!customerMap[custName]) customerMap[custName] = { name: custName, visits: 0, spentMinor: 0 };
                customerMap[custName].visits += 1;
                customerMap[custName].spentMinor += toMinor(inv.grand_total || 0, decimals);
            }

            for (const item of inv.items || []) {
                const catName = item.Product?.Category?.name || 'Uncategorized';
                if (!categoryMap[catName]) categoryMap[catName] = { name: catName, revenueMinor: 0, quantity: 0 };
                categoryMap[catName].revenueMinor += toMinor(item.line_total || 0, decimals);
                categoryMap[catName].quantity += Number(item.quantity || 0);
            }
        }

        for (const cn of creditNotes) {
            const custName = cn.invoice?.customer_name && String(cn.invoice.customer_name).trim()
                ? String(cn.invoice.customer_name).trim()
                : null;
            if (custName && customerMap[custName]) {
                customerMap[custName].spentMinor -= toMinor(cn.total_refund || 0, decimals);
            }

            for (const cnItem of cn.items || []) {
                const catName = cnItem.product?.Category?.name || 'Uncategorized';
                if (!categoryMap[catName]) categoryMap[catName] = { name: catName, revenueMinor: 0, quantity: 0 };
                categoryMap[catName].revenueMinor -= toMinor(cnItem.line_total || 0, decimals);
                categoryMap[catName].quantity -= Number(cnItem.quantity || 0);
            }
        }

        const salesByCategory = Object.values(categoryMap)
            .filter((c) => c.revenueMinor > 0 || c.quantity > 0)
            .map((c) => ({ name: c.name, quantity: c.quantity, revenue: fromMinor(c.revenueMinor, decimals) }))
            .sort((a, b) => b.revenue - a.revenue);

        const salesByHour = Object.values(hourMap)
            .map((h) => ({ hour: h.hour, count: h.count, revenue: fromMinor(h.revenueMinor, decimals) }))
            .sort((a, b) => a.hour - b.hour);

        const topCustomers = Object.values(customerMap)
            .map((c) => ({ name: c.name, visits: c.visits, spent: fromMinor(c.spentMinor, decimals) }))
            .sort((a, b) => b.spent - a.spent)
            .slice(0, 10);

        res.json({ salesByCategory, salesByHour, topCustomers });
    } catch (error) {
        console.error('Advanced Analytics Error:', error);
        res.status(500).json({ error: 'Failed to fetch advanced analytics' });
    }
};

const getTaxSummary = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { startDate, endDate, timeZone, tzOffset } = req.query;

        const shop = await Shop.findByPk(shop_id);
        const country = (shop?.country || 'AE').toUpperCase();
        const countryConfig = getCountryConfig(country);
        const currency = shop?.currency || countryConfig.currency || 'AED';
        const decimals = currency === 'KWD' ? 3 : 2;
        const configuredTaxMode = countryConfig.taxMode; // 'GST' | 'VAT' | 'NONE'
        const isTaxActive = (configuredTaxMode === 'GST' && shop?.gst_enabled !== false) ||
            (configuredTaxMode === 'VAT' && shop?.vat_enabled !== false);

        const period = resolveReportPeriod({
            startDate,
            endDate,
            timeZone,
            tzOffset,
            defaultDays: 30
        });

        const invoices = await Invoice.findAll({
            where: {
                shop_id,
                ...FINALIZED_INVOICE_WHERE(Op),
                date: { [Op.between]: [period.startInstant, period.endInstant] }
            },
            include: [{ model: InvoiceItem, as: 'items' }]
        });

        const creditNotes = await CreditNote.findAll({
            where: {
                shop_id,
                return_date: { [Op.between]: [period.startStr, period.endStr] }
            },
            include: [{ model: CreditNoteItem, as: 'items' }]
        });

        const sales = {
            count: invoices.length,
            taxableMinor: 0,
            cgstMinor: 0,
            sgstMinor: 0,
            igstMinor: 0,
            vatMinor: 0,
            taxTotalMinor: 0,
            roundOffMinor: 0,
            grandTotalMinor: 0
        };

        const rateMap = new Map();
        const hsnMap = new Map();

        const getRateBucket = (rateFraction) => {
            const pct = Math.round((Number(rateFraction || 0) > 1 ? Number(rateFraction) : Number(rateFraction || 0) * 100) * 100) / 100;
            const key = `${pct}`;
            if (!rateMap.has(key)) {
                rateMap.set(key, {
                    rate_pct: pct,
                    taxableMinor: 0,
                    cgstMinor: 0,
                    sgstMinor: 0,
                    igstMinor: 0,
                    taxMinor: 0,
                    reversedTaxableMinor: 0,
                    reversedTaxMinor: 0
                });
            }
            return rateMap.get(key);
        };

        const getHsnBucket = (hsn, rateFraction) => {
            const hsnCode = (hsn && String(hsn).trim()) ? String(hsn).trim() : 'UNSPECIFIED';
            const pct = Math.round((Number(rateFraction || 0) > 1 ? Number(rateFraction) : Number(rateFraction || 0) * 100) * 100) / 100;
            const key = `${hsnCode}__${pct}`;
            if (!hsnMap.has(key)) {
                hsnMap.set(key, {
                    hsn_sac: hsnCode,
                    rate_pct: pct,
                    qty: 0,
                    taxableMinor: 0,
                    cgstMinor: 0,
                    sgstMinor: 0,
                    igstMinor: 0,
                    taxMinor: 0,
                    totalMinor: 0
                });
            }
            return hsnMap.get(key);
        };

        for (const inv of invoices) {
            const isV2 = Number(inv.calculation_version || 1) >= 2 && inv.taxable_total !== null && inv.taxable_total !== undefined;
            const invTaxableMinor = isV2
                ? toMinor(inv.taxable_total || 0, decimals)
                : Math.max(0, toMinor(inv.subtotal || 0, decimals) - toMinor(inv.discount || 0, decimals));
            const invCgstMinor = toMinor(inv.cgst_total || 0, decimals);
            const invSgstMinor = toMinor(inv.sgst_total || 0, decimals);
            const invIgstMinor = toMinor(inv.igst_total || 0, decimals);
            const invTaxMinor = toMinor(inv.tax_total || 0, decimals);

            sales.taxableMinor += invTaxableMinor;
            sales.cgstMinor += invCgstMinor;
            sales.sgstMinor += invSgstMinor;
            sales.igstMinor += invIgstMinor;
            sales.taxTotalMinor += invTaxMinor;
            if ((inv.tax_mode || configuredTaxMode) === 'VAT') {
                sales.vatMinor += invTaxMinor;
            }
            sales.roundOffMinor += toMinor(inv.round_off || 0, decimals);
            sales.grandTotalMinor += toMinor(inv.grand_total || 0, decimals);

            for (const item of inv.items || []) {
                const lineTaxableMinor = toMinor(item.taxable_amount || 0, decimals);
                const lineCgstMinor = toMinor(item.cgst_amount || 0, decimals);
                const lineSgstMinor = toMinor(item.sgst_amount || 0, decimals);
                const lineIgstMinor = toMinor(item.igst_amount || 0, decimals);
                const lineTaxMinor = toMinor(item.tax_amount || 0, decimals);
                const lineTotalMinor = toMinor(item.line_total || 0, decimals);

                const rBucket = getRateBucket(item.tax_rate);
                rBucket.taxableMinor += lineTaxableMinor;
                rBucket.cgstMinor += lineCgstMinor;
                rBucket.sgstMinor += lineSgstMinor;
                rBucket.igstMinor += lineIgstMinor;
                rBucket.taxMinor += lineTaxMinor;

                const hBucket = getHsnBucket(item.hsn_sac, item.tax_rate);
                hBucket.qty += Number(item.quantity || 0);
                hBucket.taxableMinor += lineTaxableMinor;
                hBucket.cgstMinor += lineCgstMinor;
                hBucket.sgstMinor += lineSgstMinor;
                hBucket.igstMinor += lineIgstMinor;
                hBucket.taxMinor += lineTaxMinor;
                hBucket.totalMinor += lineTotalMinor;
            }
        }

        const reversals = {
            count: creditNotes.length,
            taxableMinor: 0,
            cgstMinor: 0,
            sgstMinor: 0,
            igstMinor: 0,
            vatMinor: 0,
            taxTotalMinor: 0,
            roundOffMinor: 0,
            totalRefundMinor: 0
        };

        for (const cn of creditNotes) {
            reversals.taxableMinor += toMinor(cn.taxable_total || 0, decimals);
            reversals.cgstMinor += toMinor(cn.cgst_total || 0, decimals);
            reversals.sgstMinor += toMinor(cn.sgst_total || 0, decimals);
            reversals.igstMinor += toMinor(cn.igst_total || 0, decimals);
            reversals.vatMinor += toMinor(cn.vat_total || 0, decimals);
            reversals.taxTotalMinor += toMinor(cn.tax_total || 0, decimals);
            reversals.roundOffMinor += toMinor(cn.round_off || 0, decimals);
            reversals.totalRefundMinor += toMinor(cn.total_refund || 0, decimals);

            for (const cnItem of cn.items || []) {
                const lineTaxableMinor = toMinor(cnItem.taxable_amount || 0, decimals);
                const lineCgstMinor = toMinor(cnItem.cgst_amount || 0, decimals);
                const lineSgstMinor = toMinor(cnItem.sgst_amount || 0, decimals);
                const lineIgstMinor = toMinor(cnItem.igst_amount || 0, decimals);
                const lineTaxMinor = toMinor(cnItem.tax_amount || 0, decimals);
                const lineTotalMinor = toMinor(cnItem.line_total || 0, decimals);

                const rBucket = getRateBucket(cnItem.tax_rate);
                rBucket.reversedTaxableMinor += lineTaxableMinor;
                rBucket.reversedTaxMinor += lineTaxMinor;
                rBucket.cgstMinor -= lineCgstMinor;
                rBucket.sgstMinor -= lineSgstMinor;
                rBucket.igstMinor -= lineIgstMinor;

                const hBucket = getHsnBucket(cnItem.hsn_sac, cnItem.tax_rate);
                hBucket.qty -= Number(cnItem.quantity || 0);
                hBucket.taxableMinor -= lineTaxableMinor;
                hBucket.cgstMinor -= lineCgstMinor;
                hBucket.sgstMinor -= lineSgstMinor;
                hBucket.igstMinor -= lineIgstMinor;
                hBucket.taxMinor -= lineTaxMinor;
                hBucket.totalMinor -= lineTotalMinor;
            }
        }

        const rateBreakdown = Array.from(rateMap.values())
            .sort((a, b) => a.rate_pct - b.rate_pct)
            .map((r) => ({
                rate_pct: r.rate_pct,
                gross_taxable: fromMinor(r.taxableMinor, decimals),
                reversed_taxable: fromMinor(r.reversedTaxableMinor, decimals),
                net_taxable: fromMinor(r.taxableMinor - r.reversedTaxableMinor, decimals),
                cgst: fromMinor(r.cgstMinor, decimals),
                sgst: fromMinor(r.sgstMinor, decimals),
                igst: fromMinor(r.igstMinor, decimals),
                gross_tax: fromMinor(r.taxMinor, decimals),
                reversed_tax: fromMinor(r.reversedTaxMinor, decimals),
                net_tax: fromMinor(r.taxMinor - r.reversedTaxMinor, decimals)
            }));

        const hsnSummary = Array.from(hsnMap.values())
            .sort((a, b) => a.hsn_sac.localeCompare(b.hsn_sac) || a.rate_pct - b.rate_pct)
            .map((h) => ({
                hsn_sac: h.hsn_sac,
                rate_pct: h.rate_pct,
                quantity: h.qty,
                taxable_value: fromMinor(h.taxableMinor, decimals),
                cgst: fromMinor(h.cgstMinor, decimals),
                sgst: fromMinor(h.sgstMinor, decimals),
                igst: fromMinor(h.igstMinor, decimals),
                tax_amount: fromMinor(h.taxMinor, decimals),
                total_value: fromMinor(h.totalMinor, decimals)
            }));

        const historicalTaxModes = Array.from(new Set(
            [...invoices, ...creditNotes]
                .filter((doc) => doc.tax_mode && doc.tax_mode !== 'NONE' && (Number(doc.tax_total || 0) > 0 || Number(doc.cgst_total || 0) > 0 || Number(doc.sgst_total || 0) > 0 || Number(doc.igst_total || 0) > 0))
                .map((doc) => doc.tax_mode)
        ));
        const hasHistoricalTax = sales.taxTotalMinor > 0 || reversals.taxTotalMinor > 0 || historicalTaxModes.length > 0;
        const shouldDisplayTaxSummary = Boolean(isTaxActive || hasHistoricalTax);

        res.json({
            country,
            currency,
            decimals,
            tax_mode: configuredTaxMode,
            tax_active: isTaxActive,
            has_historical_tax: hasHistoricalTax,
            historical_tax_modes: historicalTaxModes,
            should_display_tax_summary: shouldDisplayTaxSummary,
            sales: {
                invoice_count: sales.count,
                taxable_total: fromMinor(sales.taxableMinor, decimals),
                cgst_total: fromMinor(sales.cgstMinor, decimals),
                sgst_total: fromMinor(sales.sgstMinor, decimals),
                igst_total: fromMinor(sales.igstMinor, decimals),
                vat_total: fromMinor(sales.vatMinor, decimals),
                tax_total: fromMinor(sales.taxTotalMinor, decimals),
                round_off_total: fromMinor(sales.roundOffMinor, decimals),
                grand_total: fromMinor(sales.grandTotalMinor, decimals)
            },
            credit_notes: {
                credit_note_count: reversals.count,
                taxable_total: fromMinor(reversals.taxableMinor, decimals),
                cgst_total: fromMinor(reversals.cgstMinor, decimals),
                sgst_total: fromMinor(reversals.sgstMinor, decimals),
                igst_total: fromMinor(reversals.igstMinor, decimals),
                vat_total: fromMinor(reversals.vatMinor, decimals),
                tax_total: fromMinor(reversals.taxTotalMinor, decimals),
                round_off_total: fromMinor(reversals.roundOffMinor, decimals),
                total_refund: fromMinor(reversals.totalRefundMinor, decimals)
            },
            net_liability: {
                taxable_total: fromMinor(sales.taxableMinor - reversals.taxableMinor, decimals),
                cgst_total: fromMinor(sales.cgstMinor - reversals.cgstMinor, decimals),
                sgst_total: fromMinor(sales.sgstMinor - reversals.sgstMinor, decimals),
                igst_total: fromMinor(sales.igstMinor - reversals.igstMinor, decimals),
                vat_total: fromMinor(sales.vatMinor - reversals.vatMinor, decimals),
                tax_total: fromMinor(sales.taxTotalMinor - reversals.taxTotalMinor, decimals),
                net_sales_total: fromMinor(sales.grandTotalMinor - reversals.totalRefundMinor, decimals)
            },
            rateBreakdown,
            hsnSummary
        });
    } catch (error) {
        console.error('Tax Summary Error:', error);
        res.status(500).json({ error: 'Failed to fetch tax summary' });
    }
};

module.exports = {
    getDashboardStats,
    getFullDashboardStats,
    getDailySales,
    getProfitAnalysis,
    getTrendData,
    getAdvancedAnalytics,
    getTaxSummary
};
