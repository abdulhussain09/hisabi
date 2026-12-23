const { toMinor, fromMinor } = require('./invoiceCalculationEngine');

const FINALIZED_INVOICE_WHERE = (Op) => ({
    status: { [Op.ne]: 'void' },
    [Op.or]: [
        { lifecycle_status: null },
        { lifecycle_status: { [Op.notIn]: ['draft', 'voided'] } }
    ]
});

function validateTimeZone(timeZone) {
    if (!timeZone || typeof timeZone !== 'string') return null;
    const trimmed = timeZone.trim();
    if (!trimmed) return null;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
        return trimmed;
    } catch {
        return null;
    }
}

function sanitizeTzOffset(tzOffset) {
    if (tzOffset === undefined || tzOffset === null || tzOffset === '') return 0;
    const n = parseInt(tzOffset, 10);
    if (!Number.isInteger(n) || n < -840 || n > 840) return 0;
    return n;
}

function parseYmd(str) {
    if (typeof str !== 'string') return null;
    const m = str.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const year = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const check = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    if (
        check.getUTCFullYear() !== year ||
        check.getUTCMonth() !== month - 1 ||
        check.getUTCDate() !== day
    ) {
        return null;
    }
    return { year, month, day };
}

function getZonedDateParts(instant, timeZone) {
    const dt = instant instanceof Date ? instant : new Date(instant);
    const dtf = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    });
    const parts = {};
    for (const p of dtf.formatToParts(dt)) {
        if (p.type !== 'literal') parts[p.type] = parseInt(p.value, 10);
    }
    return {
        year: parts.year,
        month: parts.month,
        day: parts.day,
        hour: (parts.hour || 0) % 24,
        minute: parts.minute || 0,
        second: parts.second || 0
    };
}

function toZonedDayString(instant, timeZone = null, tzOffset = 0) {
    if (typeof instant === 'string' && parseYmd(instant)) {
        return instant.trim();
    }
    const dt = instant instanceof Date ? instant : new Date(instant);
    if (Number.isNaN(dt.getTime())) return null;

    const validTz = validateTimeZone(timeZone);
    if (validTz) {
        const p = getZonedDateParts(dt, validTz);
        return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    }

    const offsetMs = sanitizeTzOffset(tzOffset) * 60000;
    return new Date(dt.getTime() - offsetMs).toISOString().slice(0, 10);
}

function toZonedHour(instant, timeZone = null, tzOffset = 0) {
    const dt = instant instanceof Date ? instant : new Date(instant);
    if (Number.isNaN(dt.getTime())) return 0;

    const validTz = validateTimeZone(timeZone);
    if (validTz) {
        return getZonedDateParts(dt, validTz).hour;
    }

    const offsetMs = sanitizeTzOffset(tzOffset) * 60000;
    return new Date(dt.getTime() - offsetMs).getUTCHours();
}

function zonedWallTimeToUtc(dateStr, endOfDay = false, timeZone = null, tzOffset = 0) {
    const parsed = parseYmd(dateStr);
    if (!parsed) return null;
    const { year, month, day } = parsed;
    const hh = endOfDay ? 23 : 0;
    const mm = endOfDay ? 59 : 0;
    const ss = endOfDay ? 59 : 0;
    const ms = endOfDay ? 999 : 0;

    const targetWallUtcMs = Date.UTC(year, month - 1, day, hh, mm, ss, ms);
    const validTz = validateTimeZone(timeZone);
    if (validTz) {
        // Two-pass convergence resolves exact UTC instant including DST boundaries
        const p1 = getZonedDateParts(new Date(targetWallUtcMs), validTz);
        const wall1 = Date.UTC(p1.year, p1.month - 1, p1.day, p1.hour, p1.minute, p1.second, ms);
        const guess1 = targetWallUtcMs + (targetWallUtcMs - wall1);

        const p2 = getZonedDateParts(new Date(guess1), validTz);
        const wall2 = Date.UTC(p2.year, p2.month - 1, p2.day, p2.hour, p2.minute, p2.second, ms);
        const finalMs = guess1 + (targetWallUtcMs - wall2);
        return new Date(finalMs);
    }

    const offsetMs = sanitizeTzOffset(tzOffset) * 60000;
    return new Date(targetWallUtcMs + offsetMs);
}

function iterateCalendarDays(startStr, endStr, maxDays = 1096) {
    const s = parseYmd(startStr);
    const e = parseYmd(endStr);
    if (!s || !e) return [];
    const startNoon = new Date(Date.UTC(s.year, s.month - 1, s.day, 12, 0, 0));
    const endNoon = new Date(Date.UTC(e.year, e.month - 1, e.day, 12, 0, 0));
    if (startNoon > endNoon) return [];

    const out = [];
    const cursor = new Date(startNoon.getTime());
    while (cursor <= endNoon && out.length < maxDays) {
        out.push(cursor.toISOString().slice(0, 10));
        cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return out;
}

function shiftYmd(dateStr, deltaDays) {
    const parsed = parseYmd(dateStr);
    if (!parsed) return dateStr;
    const noon = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0));
    noon.setUTCDate(noon.getUTCDate() + deltaDays);
    return noon.toISOString().slice(0, 10);
}

function resolveReportPeriod({ startDate, endDate, date, timeZone, tzOffset, defaultDays = 30, now = new Date() } = {}) {
    const validTz = validateTimeZone(timeZone);
    const safeOffset = sanitizeTzOffset(tzOffset);
    const todayLocalStr = toZonedDayString(now, validTz, safeOffset);

    let startStr = null;
    let endStr = null;

    if (parseYmd(startDate) && parseYmd(endDate)) {
        startStr = startDate.trim();
        endStr = endDate.trim();
    } else if (parseYmd(date)) {
        startStr = date.trim();
        endStr = date.trim();
    } else {
        endStr = todayLocalStr;
        startStr = shiftYmd(endStr, -(Math.max(1, defaultDays) - 1));
    }

    if (startStr > endStr) {
        const tmp = startStr;
        startStr = endStr;
        endStr = tmp;
    }

    const startInstant = zonedWallTimeToUtc(startStr, false, validTz, safeOffset);
    const endInstant = zonedWallTimeToUtc(endStr, true, validTz, safeOffset);
    const days = iterateCalendarDays(startStr, endStr);

    return {
        startStr,
        endStr,
        startInstant,
        endInstant,
        timeZone: validTz,
        tzOffset: safeOffset,
        days
    };
}

/**
 * Single authoritative minor-unit accounting aggregator for Reports KPIs, Charts, and Financial Log.
 * Ensures Net Revenue = Gross Taxable Sales - Credit Note Taxable Reversals,
 * Net COGS = Sold COGS - Returned COGS (from linked InvoiceItem.cost_price),
 * Gross Profit = Net Revenue - Net COGS,
 * Net Profit = Gross Profit - Operating Expenses.
 * Legacy Return.refund_amount (which lacks tax breakdown snapshots) is tracked separately.
 */
function aggregatePeriodFinancials({
    invoices = [],
    creditNotes = [],
    expenses = [],
    legacyReturns = [],
    days = [],
    timeZone = null,
    tzOffset = 0,
    decimals = 2
}) {
    const dayBuckets = new Map();
    const createEmptyBucket = (dateStr) => ({
        date: dateStr,
        grossSalesMinor: 0,
        refundsMinor: 0,
        legacyRefundsMinor: 0,
        grossRevenueMinor: 0,
        cnRevenueMinor: 0,
        grossCogsMinor: 0,
        returnedCogsMinor: 0,
        expenseMinor: 0,
        invoiceCount: 0,
        creditNoteCount: 0,
        legacyReturnCount: 0,
        expenseCount: 0
    });

    for (const d of days) {
        dayBuckets.set(d, createEmptyBucket(d));
    }

    const getBucket = (dateStr) => {
        if (!dateStr) return null;
        if (dayBuckets.has(dateStr)) return dayBuckets.get(dateStr);
        // Only include records explicitly matching requested calendar days if days provided
        if (days.length > 0) return null;
        const b = createEmptyBucket(dateStr);
        dayBuckets.set(dateStr, b);
        return b;
    };

    const productSalesMap = new Map();
    const totalsMinor = {
        grossSalesMinor: 0,
        creditNoteRefundsMinor: 0,
        legacyReturnRefundsMinor: 0,
        grossRevenueMinor: 0,
        cnRevenueReversalMinor: 0,
        grossCogsMinor: 0,
        returnedCogsMinor: 0,
        expenseMinor: 0,
        dueMinor: 0,
        invoiceCount: 0,
        creditNoteCount: 0,
        legacyReturnCount: 0,
        expenseCount: 0
    };

    for (const inv of invoices) {
        if (inv.status === 'void' || inv.lifecycle_status === 'voided' || inv.lifecycle_status === 'draft') {
            continue;
        }
        const dayStr = toZonedDayString(inv.date || inv.created_at, timeZone, tzOffset);
        const bucket = getBucket(dayStr);
        if (!bucket) continue;

        const invGrandMinor = toMinor(inv.grand_total || 0, decimals);
        const isV2 = Number(inv.calculation_version || 1) >= 2 && inv.taxable_total !== null && inv.taxable_total !== undefined;
        const invRevMinor = isV2
            ? toMinor(inv.taxable_total || 0, decimals)
            : Math.max(0, toMinor(inv.subtotal || 0, decimals) - toMinor(inv.discount || 0, decimals));
        const invDueMinor = toMinor(inv.due_amount || 0, decimals);

        let invCogsMinor = 0;
        for (const item of inv.items || []) {
            const qty = Number(item.quantity || 0);
            const itemCostMinor = toMinor(item.cost_price || 0, decimals) * qty;
            const itemLineMinor = toMinor(item.line_total || 0, decimals);
            invCogsMinor += itemCostMinor;

            const prodKey = item.product_id || item.item_name || 'custom';
            const existingProd = productSalesMap.get(prodKey) || {
                name: item.item_name || item.Product?.name || 'Item',
                quantity: 0,
                grossRevenueMinor: 0,
                refundedRevenueMinor: 0
            };
            existingProd.quantity += qty;
            existingProd.grossRevenueMinor += itemLineMinor;
            productSalesMap.set(prodKey, existingProd);
        }

        bucket.grossSalesMinor += invGrandMinor;
        bucket.grossRevenueMinor += invRevMinor;
        bucket.grossCogsMinor += invCogsMinor;
        bucket.invoiceCount += 1;

        totalsMinor.grossSalesMinor += invGrandMinor;
        totalsMinor.grossRevenueMinor += invRevMinor;
        totalsMinor.grossCogsMinor += invCogsMinor;
        totalsMinor.dueMinor += invDueMinor;
        totalsMinor.invoiceCount += 1;
    }

    for (const cn of creditNotes) {
        const dayStr = toZonedDayString(cn.return_date || cn.created_at, timeZone, tzOffset);
        const bucket = getBucket(dayStr);
        if (!bucket) continue;

        const cnRefundMinor = toMinor(cn.total_refund || 0, decimals);
        const cnRevMinor = toMinor(cn.taxable_total || 0, decimals);

        let cnCogsMinor = 0;
        for (const cnItem of cn.items || []) {
            const qty = Number(cnItem.quantity || 0);
            const unitCost = cnItem.invoiceItem?.cost_price ?? cnItem.cost_price ?? 0;
            cnCogsMinor += toMinor(unitCost, decimals) * qty;

            const prodKey = cnItem.product_id || cnItem.item_name || 'custom';
            const entry = productSalesMap.get(prodKey) || {
                name: cnItem.item_name || cnItem.invoiceItem?.item_name || 'Item',
                quantity: 0,
                grossRevenueMinor: 0,
                refundedRevenueMinor: 0
            };
            entry.quantity -= qty;
            entry.refundedRevenueMinor += toMinor(cnItem.line_total || 0, decimals);
            productSalesMap.set(prodKey, entry);
        }

        bucket.refundsMinor += cnRefundMinor;
        bucket.cnRevenueMinor += cnRevMinor;
        bucket.returnedCogsMinor += cnCogsMinor;
        bucket.creditNoteCount += 1;

        totalsMinor.creditNoteRefundsMinor += cnRefundMinor;
        totalsMinor.cnRevenueReversalMinor += cnRevMinor;
        totalsMinor.returnedCogsMinor += cnCogsMinor;
        totalsMinor.creditNoteCount += 1;
    }

    for (const exp of expenses) {
        const dayStr = toZonedDayString(exp.expense_date || exp.created_at, timeZone, tzOffset);
        const bucket = getBucket(dayStr);
        if (!bucket) continue;

        const expMinor = toMinor(exp.amount || 0, decimals);
        bucket.expenseMinor += expMinor;
        bucket.expenseCount += 1;

        totalsMinor.expenseMinor += expMinor;
        totalsMinor.expenseCount += 1;
    }

    for (const ret of legacyReturns) {
        const dayStr = toZonedDayString(ret.return_date || ret.created_at, timeZone, tzOffset);
        const bucket = getBucket(dayStr);
        if (!bucket) continue;

        const retMinor = toMinor(ret.refund_amount || 0, decimals);
        bucket.legacyRefundsMinor += retMinor;
        bucket.legacyReturnCount += 1;

        totalsMinor.legacyReturnRefundsMinor += retMinor;
        totalsMinor.legacyReturnCount += 1;
    }

    const dailySeries = Array.from(dayBuckets.values()).map((b) => {
        const netSalesMinor = b.grossSalesMinor - b.refundsMinor;
        const netRevenueMinor = b.grossRevenueMinor - b.cnRevenueMinor;
        const netCogsMinor = b.grossCogsMinor - b.returnedCogsMinor;
        const grossProfitMinor = netRevenueMinor - netCogsMinor;
        const netProfitMinor = grossProfitMinor - b.expenseMinor;
        const hasActivity = (
            b.invoiceCount > 0 ||
            b.creditNoteCount > 0 ||
            b.expenseCount > 0 ||
            b.legacyReturnCount > 0 ||
            b.grossSalesMinor !== 0 ||
            b.refundsMinor !== 0 ||
            b.expenseMinor !== 0 ||
            b.legacyRefundsMinor !== 0
        );

        return {
            date: b.date,
            grossSales: fromMinor(b.grossSalesMinor, decimals),
            refunds: fromMinor(b.refundsMinor, decimals),
            legacyRefunds: fromMinor(b.legacyRefundsMinor, decimals),
            netSales: fromMinor(netSalesMinor, decimals),
            grossRevenue: fromMinor(b.grossRevenueMinor, decimals),
            creditNoteRevenue: fromMinor(b.cnRevenueMinor, decimals),
            revenue: fromMinor(netRevenueMinor, decimals),
            cogs: fromMinor(netCogsMinor, decimals),
            expense: fromMinor(b.expenseMinor, decimals),
            grossProfit: fromMinor(grossProfitMinor, decimals),
            netProfit: fromMinor(netProfitMinor, decimals),
            profit: fromMinor(netProfitMinor, decimals),
            invoiceCount: b.invoiceCount,
            creditNoteCount: b.creditNoteCount,
            legacyReturnCount: b.legacyReturnCount,
            expenseCount: b.expenseCount,
            hasActivity
        };
    });

    const netSalesMinor = totalsMinor.grossSalesMinor - totalsMinor.creditNoteRefundsMinor;
    const netRevenueMinor = totalsMinor.grossRevenueMinor - totalsMinor.cnRevenueReversalMinor;
    const netCogsMinor = totalsMinor.grossCogsMinor - totalsMinor.returnedCogsMinor;
    const grossProfitMinor = netRevenueMinor - netCogsMinor;
    const netProfitMinor = grossProfitMinor - totalsMinor.expenseMinor;

    const netRevenue = fromMinor(netRevenueMinor, decimals);
    const grossProfit = fromMinor(grossProfitMinor, decimals);
    const netProfit = fromMinor(netProfitMinor, decimals);

    const grossMargin = netRevenue > 0 ? parseFloat(((grossProfit / netRevenue) * 100).toFixed(2)) : 0;
    const profitMargin = netRevenue > 0 ? parseFloat(((netProfit / netRevenue) * 100).toFixed(2)) : 0;

    const breakdown = Array.from(productSalesMap.values()).map((p) => ({
        name: p.name,
        quantity: p.quantity,
        revenue: fromMinor(p.grossRevenueMinor - p.refundedRevenueMinor, decimals)
    }));

    return {
        dailySeries,
        financialLog: dailySeries.filter((row) => row.hasActivity),
        breakdown,
        totals: {
            grossSales: fromMinor(totalsMinor.grossSalesMinor, decimals),
            creditNoteRefunds: fromMinor(totalsMinor.creditNoteRefundsMinor, decimals),
            legacyReturnRefunds: fromMinor(totalsMinor.legacyReturnRefundsMinor, decimals),
            netSales: fromMinor(netSalesMinor, decimals),
            grossRevenue: fromMinor(totalsMinor.grossRevenueMinor, decimals),
            creditNoteRevenueReversal: fromMinor(totalsMinor.cnRevenueReversalMinor, decimals),
            netRevenue,
            grossCogs: fromMinor(totalsMinor.grossCogsMinor, decimals),
            returnedCogs: fromMinor(totalsMinor.returnedCogsMinor, decimals),
            netCogs: fromMinor(netCogsMinor, decimals),
            grossProfit,
            totalExpenses: fromMinor(totalsMinor.expenseMinor, decimals),
            netProfit,
            grossMargin,
            profitMargin,
            totalDue: fromMinor(totalsMinor.dueMinor, decimals),
            invoiceCount: totalsMinor.invoiceCount,
            creditNoteCount: totalsMinor.creditNoteCount,
            legacyReturnCount: totalsMinor.legacyReturnCount,
            expenseCount: totalsMinor.expenseCount,
            activeDaysCount: dailySeries.filter((r) => r.hasActivity).length
        }
    };
}

module.exports = {
    FINALIZED_INVOICE_WHERE,
    validateTimeZone,
    sanitizeTzOffset,
    parseYmd,
    toZonedDayString,
    toZonedHour,
    zonedWallTimeToUtc,
    iterateCalendarDays,
    resolveReportPeriod,
    aggregatePeriodFinancials
};
