/**
 * Authoritative Minor-Unit Invoice Calculation Engine for Hisabi POS (Backend)
 * Guarantees deterministic paise/fils arithmetic, product-wise GST/VAT,
 * Inclusive vs. Exclusive pricing, Manual Override inclusive rule, and historical snapshot rendering.
 */

const { getCountryConfig, resolveTransactionPlaceOfSupply, resolveIndianState } = require('../config/countryConfig');
const { getAmountInWords } = require('./amountInWords');

function getDecimals(currency, country) {
    return currency === 'KWD' || country === 'KW' ? 3 : 2;
}

function toMinor(val, decimals = 2) {
    if (val === undefined || val === null || val === '') return 0;
    const num = typeof val === 'number' ? val : Number(String(val).trim());
    if (!Number.isFinite(num)) return 0;
    const sign = num < 0 ? -1 : 1;
    const absStr = Math.abs(num).toFixed(decimals + 6);
    const [intPart, fracPart = ''] = absStr.split('.');
    const padded = fracPart.padEnd(decimals + 1, '0');
    const kept = padded.slice(0, decimals);
    const nextDigit = parseInt(padded[decimals] || '0', 10);
    let minor = parseInt(intPart + kept, 10);
    if (nextDigit >= 5) minor += 1;
    return sign * minor;
}

function fromMinor(minor, decimals = 2) {
    const scale = decimals === 3 ? 1000 : 100;
    return Number((Number(minor || 0) / scale).toFixed(decimals));
}

function round(val, decimals = 2) {
    return fromMinor(toMinor(val, decimals), decimals);
}

function normalizeTaxRate(rawRate) {
    if (rawRate === undefined || rawRate === null || rawRate === '') {
        return { valid: false, missing: true, rate: 0, rateBps: 0 };
    }
    const num = Number(rawRate);
    if (!Number.isFinite(num) || num < 0) {
        return { valid: false, missing: false, rate: 0, rateBps: 0 };
    }
    const rate = num > 1 ? num / 100 : num;
    if (rate > 1) {
        return { valid: false, missing: false, rate: 0, rateBps: 0 };
    }
    const rateBps = Math.round(rate * 10000);
    return { valid: true, missing: false, rate: rateBps / 10000, rateBps };
}

function allocateProportionally(totalMinor, weights) {
    const n = weights.length;
    if (n === 0 || totalMinor <= 0) return new Array(n).fill(0);
    const sumWeights = weights.reduce((acc, w) => acc + w, 0);
    if (sumWeights <= 0) return new Array(n).fill(0);

    const cappedTotal = Math.min(totalMinor, sumWeights);
    const shares = new Array(n).fill(0);
    const remainders = [];
    let allocatedSum = 0;

    for (let i = 0; i < n; i++) {
        const num = cappedTotal * weights[i];
        const floorShare = Math.floor(num / sumWeights);
        shares[i] = floorShare;
        allocatedSum += floorShare;
        remainders.push({ index: i, rem: num % sumWeights });
    }

    let leftover = cappedTotal - allocatedSum;
    if (leftover > 0) {
        remainders.sort((a, b) => (b.rem !== a.rem ? b.rem - a.rem : a.index - b.index));
        for (let k = 0; k < leftover && k < remainders.length; k++) {
            shares[remainders[k].index] += 1;
        }
    }

    return shares;
}

/**
 * Calculate complete normalized invoice view model using integer minor units.
 */
function calculateInvoice({
    items = [],
    shop = {},
    globalDiscount = 0,
    postTaxDiscount = 0,
    paidAmount = 0,
    sellerState = '',
    buyerState = '',
    buyerCode = '',
    buyerTaxId = '',
    buyerAddress = '',
    isCounterSale = false,
    reverseCharge = false,
    strict = false
}) {
    const country = (shop.country || 'AE').toUpperCase();
    const countryConfig = getCountryConfig(country);
    const decimals = getDecimals(shop.currency || countryConfig.currency, country);
    const taxMode = countryConfig.taxMode;

    const isGST = taxMode === 'GST';
    const isVAT = taxMode === 'VAT';
    const isTaxActive = (isGST && shop.gst_enabled !== false) || (isVAT && shop.vat_enabled !== false);

    const errors = [];

    // 1. Resolve India Place of Supply without silently guessing missing/ambiguous states
    let isIntraState = true;
    let resolvedSeller = null;
    let resolvedBuyer = null;

    if (isGST && isTaxActive) {
        const pos = resolveTransactionPlaceOfSupply({
            shop,
            sellerState,
            buyerState,
            buyerCode,
            buyerTaxId,
            buyerAddress,
            isCounterSale
        });
        if (!pos.valid) {
            errors.push({ code: 'INVALID_PLACE_OF_SUPPLY', message: pos.error });
        } else {
            isIntraState = pos.isIntraState;
            resolvedSeller = pos.seller;
            resolvedBuyer = pos.buyer;
        }
    }

    // 2. First pass: validate per-line inputs and compute pre-global-discount net values
    const stage1Lines = [];
    let grossSubtotalMinor = 0;
    let totalLineDiscountMinor = 0;

    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const qty = Number(item.quantity || 0);
        if (!Number.isFinite(qty) || qty < 0) {
            errors.push({ code: 'INVALID_QUANTITY', lineIndex: i, message: `Invalid quantity on line ${i + 1}.` });
        }

        const enteredRate = item.entered_unit_price !== undefined && item.entered_unit_price !== null
            ? item.entered_unit_price
            : (item.unit_price !== undefined ? item.unit_price : item.selling_price);
        const unitPriceMinor = toMinor(enteredRate || 0, decimals);
        if (unitPriceMinor < 0) {
            errors.push({ code: 'INVALID_PRICE', lineIndex: i, message: `Negative price not allowed on line ${i + 1}.` });
        }

        const taxCategory = item.tax_category || 'standard';
        const isRateOverridden = Boolean(item.is_rate_overridden);

        // Determine pricing mode: Manual rate override ALWAYS forces inclusive final-price calculation
        let effectivePricingMode = 'exclusive';
        if (isRateOverridden) {
            effectivePricingMode = 'inclusive';
        } else if (item.tax_pricing_mode === 'inclusive' || item.tax_pricing_mode === 'exclusive') {
            effectivePricingMode = item.tax_pricing_mode;
        } else if (shop.default_tax_pricing_mode === 'inclusive' || shop.default_tax_pricing_mode === 'exclusive') {
            effectivePricingMode = shop.default_tax_pricing_mode;
        } else if (isTaxActive && taxCategory === 'standard') {
            errors.push({
                code: 'MISSING_PRICING_MODE',
                lineIndex: i,
                message: `Item "${item.item_name || item.name || i + 1}" has no configured pricing mode (Inclusive or Exclusive).`
            });
        }

        // Determine per-line tax rate (never silently assume 18% when missing)
        let rateObj = { valid: true, rate: 0, rateBps: 0 };
        if (isTaxActive && taxCategory === 'standard') {
            const rawLineRate = item.tax_rate !== undefined && item.tax_rate !== null && item.tax_rate !== ''
                ? item.tax_rate
                : (isGST ? shop.gst_rate : shop.vat_rate);

            rateObj = normalizeTaxRate(rawLineRate);
            if (!rateObj.valid) {
                errors.push({
                    code: rateObj.missing ? 'MISSING_TAX_RATE' : 'INVALID_TAX_RATE',
                    lineIndex: i,
                    message: rateObj.missing
                        ? `Item "${item.item_name || item.name || i + 1}" is missing a configured GST/VAT rate.`
                        : `Invalid tax rate configured for "${item.item_name || item.name || i + 1}".`
                });
                rateObj = { valid: false, rate: 0, rateBps: 0 };
            }
        }

        // Reject ambiguous Reverse Charge on inclusive/overridden prices rather than inventing behavior
        if (reverseCharge && isTaxActive && taxCategory === 'standard' && rateObj.rateBps > 0 && effectivePricingMode === 'inclusive') {
            errors.push({
                code: 'RCM_INCLUSIVE_UNSUPPORTED',
                lineIndex: i,
                message: `Reverse Charge cannot be applied to GST-inclusive or manually overridden price on "${item.item_name || item.name || i + 1}".`
            });
        }

        const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 0;
        const grossMinor = Math.round(safeQty * unitPriceMinor);
        const rawDiscountMinor = Math.max(0, toMinor(item.discount || 0, decimals));
        const lineDiscountMinor = Math.min(grossMinor, rawDiscountMinor);
        const enteredNetMinor = Math.max(0, grossMinor - lineDiscountMinor);

        grossSubtotalMinor += grossMinor;
        totalLineDiscountMinor += lineDiscountMinor;

        stage1Lines.push({
            item,
            qty: safeQty,
            unitPriceMinor,
            grossMinor,
            lineDiscountMinor,
            enteredNetMinor,
            taxCategory,
            effectivePricingMode,
            isRateOverridden,
            rate: rateObj.rate,
            rateBps: rateObj.rateBps
        });
    }

    // 3. Allocate pre-tax invoice-level discount proportionally across eligible line net totals
    const preTaxGlobalDiscountMinor = Math.max(0, toMinor(globalDiscount || 0, decimals));
    const allocatedDiscounts = allocateProportionally(
        preTaxGlobalDiscountMinor,
        stage1Lines.map(l => l.enteredNetMinor)
    );
    const actualGlobalDiscountMinor = allocatedDiscounts.reduce((acc, v) => acc + v, 0);

    // 4. Second pass: calculate per-line taxable value, CGST/SGST/IGST/VAT, and line total
    const normalizedItems = [];
    let taxableSubtotalMinor = 0;
    let taxTotalMinor = 0;
    let cgstTotalMinor = 0;
    let sgstTotalMinor = 0;
    let igstTotalMinor = 0;
    let vatTotalMinor = 0;
    let rcmTotalMinor = 0;
    let linesSumMinor = 0;

    for (let i = 0; i < stage1Lines.length; i++) {
        const line = stage1Lines[i];
        const allocatedGlobalMinor = allocatedDiscounts[i] || 0;
        const finalNetMinor = Math.max(0, line.enteredNetMinor - allocatedGlobalMinor);

        let taxableMinor = finalNetMinor;
        let taxMinor = 0;
        let cgstMinor = 0;
        let sgstMinor = 0;
        let igstMinor = 0;
        let rcmMinor = 0;
        let lineTotalMinor = finalNetMinor;

        if (isTaxActive && line.rateBps > 0) {
            if (reverseCharge) {
                // Reverse charge: customer pays taxable base only; record RCM liability separately
                taxableMinor = finalNetMinor;
                rcmMinor = Math.floor((taxableMinor * line.rateBps + 5000) / 10000);
                lineTotalMinor = taxableMinor;
            } else if (line.effectivePricingMode === 'inclusive') {
                // Inclusive extraction: taxable = finalNet / (1 + rate), tax = finalNet - taxable
                const denom = 10000 + line.rateBps;
                taxableMinor = Math.floor((finalNetMinor * 10000 + Math.floor(denom / 2)) / denom);
                taxMinor = finalNetMinor - taxableMinor;
                lineTotalMinor = finalNetMinor;

                if (isGST) {
                    if (isIntraState) {
                        // Deterministic odd-paisa split so cgst + sgst === tax and taxable + tax === lineTotal
                        cgstMinor = Math.ceil(taxMinor / 2);
                        sgstMinor = taxMinor - cgstMinor;
                        igstMinor = 0;
                    } else {
                        cgstMinor = 0;
                        sgstMinor = 0;
                        igstMinor = taxMinor;
                    }
                } else if (isVAT) {
                    vatTotalMinor += taxMinor;
                }
            } else {
                // Exclusive addition: taxable = finalNet, compute GST on taxable and add
                taxableMinor = finalNetMinor;
                taxMinor = Math.floor((taxableMinor * line.rateBps + 5000) / 10000);
                if (isGST) {
                    if (isIntraState) {
                        cgstMinor = Math.ceil(taxMinor / 2);
                        sgstMinor = taxMinor - cgstMinor;
                        igstMinor = 0;
                    } else {
                        cgstMinor = 0;
                        sgstMinor = 0;
                        igstMinor = taxMinor;
                    }
                } else if (isVAT) {
                    vatTotalMinor += taxMinor;
                } else {
                    taxMinor = 0;
                }
                lineTotalMinor = taxableMinor + taxMinor;
            }
        }

        taxableSubtotalMinor += taxableMinor;
        taxTotalMinor += taxMinor;
        cgstTotalMinor += cgstMinor;
        sgstTotalMinor += sgstMinor;
        igstTotalMinor += igstMinor;
        rcmTotalMinor += rcmMinor;
        linesSumMinor += lineTotalMinor;

        const src = line.item;
        normalizedItems.push({
            product_id: src.product_id || null,
            item_name: src.item_name || src.name || 'Item',
            item_description: src.item_description || src.description || '',
            sku: src.sku || src.barcode || '',
            hsn_sac: src.hsn_sac || '',
            unit: src.unit || 'PCS',
            unit_price: fromMinor(line.unitPriceMinor, decimals),
            entered_unit_price: fromMinor(line.unitPriceMinor, decimals),
            cost_price: fromMinor(toMinor(src.cost_price || 0, decimals), decimals),
            mrp: src.mrp ? fromMinor(toMinor(src.mrp, decimals), decimals) : null,
            quantity: line.qty,
            discount: fromMinor(line.lineDiscountMinor, decimals),
            invoice_discount_allocated: fromMinor(allocatedGlobalMinor, decimals),
            gross_amount: fromMinor(line.grossMinor, decimals),
            taxable_amount: fromMinor(taxableMinor, decimals),
            tax_category: line.taxCategory,
            tax_pricing_mode: line.effectivePricingMode,
            is_rate_overridden: line.isRateOverridden,
            tax_rate: line.rate,
            tax_amount: fromMinor(taxMinor, decimals),
            rcm_tax_amount: fromMinor(rcmMinor, decimals),
            cgst_amount: fromMinor(cgstMinor, decimals),
            sgst_amount: fromMinor(sgstMinor, decimals),
            igst_amount: fromMinor(igstMinor, decimals),
            line_total: fromMinor(lineTotalMinor, decimals),
            is_custom_item: Boolean(src.is_custom_item || !src.product_id)
        });
    }

    // 5. Optional post-tax coupon settlement + separate round-off
    const postTaxDiscountMinor = Math.min(linesSumMinor, Math.max(0, toMinor(postTaxDiscount || 0, decimals)));
    const rawGrandTotalMinor = Math.max(0, linesSumMinor - postTaxDiscountMinor);

    const roundOffMode = shop.round_off_mode || (country === 'IN' ? 'nearest' : 'none');
    let grandTotalMinor = rawGrandTotalMinor;
    let roundOffMinor = 0;

    if (country === 'IN' && roundOffMode === 'nearest') {
        grandTotalMinor = Math.floor((rawGrandTotalMinor + 50) / 100) * 100;
        roundOffMinor = grandTotalMinor - rawGrandTotalMinor;
    }

    const paidMinor = Math.max(0, toMinor(paidAmount || 0, decimals));
    const dueMinor = Math.max(0, grandTotalMinor - paidMinor);

    if (strict && errors.length > 0) {
        const err = new Error(errors[0].message);
        err.code = errors[0].code;
        err.validationErrors = errors;
        throw err;
    }

    const grandTotal = fromMinor(grandTotalMinor, decimals);
    const amountInWords = getAmountInWords(grandTotal, countryConfig.currency);

    return {
        items: normalizedItems,
        totals: {
            gross_subtotal: fromMinor(grossSubtotalMinor, decimals),
            total_line_discount: fromMinor(totalLineDiscountMinor, decimals),
            taxable_subtotal: fromMinor(taxableSubtotalMinor, decimals),
            global_discount: fromMinor(actualGlobalDiscountMinor, decimals),
            post_tax_discount: fromMinor(postTaxDiscountMinor, decimals),
            taxable_total: fromMinor(taxableSubtotalMinor, decimals),
            tax_total: fromMinor(taxTotalMinor, decimals),
            rcm_tax_total: fromMinor(rcmTotalMinor, decimals),
            cgst_total: fromMinor(cgstTotalMinor, decimals),
            sgst_total: fromMinor(sgstTotalMinor, decimals),
            igst_total: fromMinor(igstTotalMinor, decimals),
            vat_total: fromMinor(vatTotalMinor, decimals),
            total_before_discount: fromMinor(grossSubtotalMinor + (stage1Lines.some(l => l.effectivePricingMode === 'exclusive') ? taxTotalMinor : 0), decimals),
            raw_grand_total: fromMinor(rawGrandTotalMinor, decimals),
            round_off: fromMinor(roundOffMinor, decimals),
            grand_total: grandTotal,
            paid_amount: fromMinor(paidMinor, decimals),
            due_amount: fromMinor(dueMinor, decimals),
            amount_in_words: amountInWords
        },
        meta: {
            calculation_version: 2,
            country,
            currency: countryConfig.currency,
            currency_decimals: decimals,
            tax_mode: taxMode,
            is_tax_active: isTaxActive,
            is_intra_state: isIntraState,
            is_reverse_charge: Boolean(reverseCharge),
            round_off_mode: roundOffMode,
            seller_state: resolvedSeller ? resolvedSeller.state : '',
            seller_state_code: resolvedSeller ? resolvedSeller.code : '',
            place_of_supply_state: resolvedBuyer ? resolvedBuyer.state : '',
            place_of_supply_code: resolvedBuyer ? resolvedBuyer.code : '',
            isValid: errors.length === 0,
            errors
        }
    };
}

/**
 * Reconstructs view model directly from a persisted historical invoice without recalculating.
 * Supports both legacy v1 snapshots and upgraded v2 snapshots identically.
 */
function buildViewModelFromPersistedInvoice(invoice = {}, shop = {}) {
    const country = (invoice.country || shop?.country || 'AE').toUpperCase();
    const countryConfig = getCountryConfig(country);
    const currency = invoice.currency || countryConfig.currency;
    const decimals = getDecimals(currency, country);
    const calcVersion = Number(invoice.calculation_version || 1);

    const rawItems = Array.isArray(invoice.items) ? invoice.items : [];
    let itemDiscountMinor = 0;
    let cgstSumMinor = 0;
    let sgstSumMinor = 0;
    let igstSumMinor = 0;
    let taxableSumMinor = 0;

    const normalizedItems = rawItems.map(item => {
        const qty = Number(item.quantity || 0);
        const unitPrice = parseFloat(item.entered_unit_price ?? item.unit_price ?? 0);
        const disc = parseFloat(item.discount || 0);
        const taxableAmt = parseFloat(item.taxable_amount || 0);
        const cgstAmt = parseFloat(item.cgst_amount || 0);
        const sgstAmt = parseFloat(item.sgst_amount || 0);
        const igstAmt = parseFloat(item.igst_amount || 0);
        const taxAmt = parseFloat(item.tax_amount || 0);
        const lineTotal = parseFloat(item.line_total || 0);

        itemDiscountMinor += toMinor(disc, decimals);
        cgstSumMinor += toMinor(cgstAmt, decimals);
        sgstSumMinor += toMinor(sgstAmt, decimals);
        igstSumMinor += toMinor(igstAmt, decimals);
        taxableSumMinor += toMinor(taxableAmt, decimals);

        return {
            id: item.id,
            product_id: item.product_id || null,
            item_name: item.item_name || item.Product?.name || 'Item',
            item_description: item.item_description || '',
            sku: item.sku || item.Product?.sku || item.Product?.barcode || '',
            hsn_sac: item.hsn_sac || '',
            unit: item.unit || 'PCS',
            unit_price: round(unitPrice, decimals),
            entered_unit_price: round(unitPrice, decimals),
            cost_price: round(item.cost_price || 0, decimals),
            mrp: item.mrp ? round(item.mrp, decimals) : null,
            quantity: qty,
            discount: round(disc, decimals),
            invoice_discount_allocated: round(item.invoice_discount_allocated || 0, decimals),
            gross_amount: round(qty * unitPrice, decimals),
            taxable_amount: round(taxableAmt, decimals),
            tax_category: item.tax_category || 'standard',
            tax_pricing_mode: item.tax_pricing_mode || 'exclusive',
            is_rate_overridden: Boolean(item.is_rate_overridden),
            tax_rate: parseFloat(item.tax_rate || 0),
            tax_amount: round(taxAmt, decimals),
            rcm_tax_amount: round(item.rcm_tax_amount || 0, decimals),
            cgst_amount: round(cgstAmt, decimals),
            sgst_amount: round(sgstAmt, decimals),
            igst_amount: round(igstAmt, decimals),
            line_total: round(lineTotal, decimals),
            is_custom_item: Boolean(item.is_custom_item || !item.product_id)
        };
    });

    const grossSubtotal = round(invoice.subtotal || 0, decimals);
    const globalDiscount = round(invoice.discount || 0, decimals);
    const taxTotal = round(invoice.tax_total || 0, decimals);
    const grandTotal = round(invoice.grand_total || 0, decimals);
    const roundOff = round(invoice.round_off || 0, decimals);
    const paidAmount = round(invoice.paid_amount || 0, decimals);
    const dueAmount = round(invoice.due_amount !== undefined ? invoice.due_amount : Math.max(0, grandTotal - paidAmount), decimals);

    const taxableTotal = invoice.taxable_total !== undefined && invoice.taxable_total !== null
        ? round(invoice.taxable_total, decimals)
        : (calcVersion >= 2 ? fromMinor(taxableSumMinor, decimals) : Math.max(0, round(grossSubtotal - globalDiscount, decimals)));

    const cgstTotal = invoice.cgst_total !== undefined && invoice.cgst_total !== null && Number(invoice.cgst_total) > 0
        ? round(invoice.cgst_total, decimals)
        : fromMinor(cgstSumMinor, decimals);
    const sgstTotal = invoice.sgst_total !== undefined && invoice.sgst_total !== null && Number(invoice.sgst_total) > 0
        ? round(invoice.sgst_total, decimals)
        : fromMinor(sgstSumMinor, decimals);
    const igstTotal = invoice.igst_total !== undefined && invoice.igst_total !== null && Number(invoice.igst_total) > 0
        ? round(invoice.igst_total, decimals)
        : fromMinor(igstSumMinor, decimals);

    const sellerCheck = invoice.seller_address_snapshot ? resolveIndianState(invoice.seller_address_snapshot) : { code: '' };
    const buyerCheck = invoice.place_of_supply_state || invoice.place_of_supply_code
        ? resolveIndianState(invoice.place_of_supply_state, invoice.place_of_supply_code)
        : { code: '' };

    const isIntraState = igstTotal <= 0 && (!buyerCheck.code || !sellerCheck.code || buyerCheck.code === sellerCheck.code);

    return {
        items: normalizedItems,
        totals: {
            gross_subtotal: grossSubtotal,
            total_line_discount: invoice.item_discount_total !== undefined ? round(invoice.item_discount_total, decimals) : fromMinor(itemDiscountMinor, decimals),
            taxable_subtotal: taxableTotal,
            global_discount: globalDiscount,
            taxable_total: taxableTotal,
            tax_total: taxTotal,
            cgst_total: cgstTotal,
            sgst_total: sgstTotal,
            igst_total: igstTotal,
            vat_total: countryConfig.taxMode === 'VAT' ? taxTotal : 0,
            round_off: roundOff,
            grand_total: grandTotal,
            paid_amount: paidAmount,
            due_amount: dueAmount,
            amount_in_words: getAmountInWords(grandTotal, currency)
        },
        meta: {
            calculation_version: calcVersion,
            is_historical_snapshot: true,
            country,
            currency,
            currency_decimals: decimals,
            tax_mode: invoice.tax_mode || countryConfig.taxMode,
            is_intra_state: isIntraState,
            is_reverse_charge: Boolean(invoice.reverse_charge),
            place_of_supply_state: invoice.place_of_supply_state || '',
            place_of_supply_code: invoice.place_of_supply_code || '',
            isValid: true,
            errors: []
        }
    };
}

module.exports = {
    calculateInvoice,
    buildViewModelFromPersistedInvoice,
    round,
    toMinor,
    fromMinor,
    normalizeTaxRate,
    allocateProportionally
};
