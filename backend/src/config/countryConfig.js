/**
 * Country Configuration for Hisabi POS Invoice Engine
 * Supports: IN (India GST), AE (UAE VAT), KW (Kuwait Commercial/Tax-Free)
 */

const COUNTRY_CONFIGS = {
    IN: {
        country: 'IN',
        countryName: 'India',
        currency: 'INR',
        currencySymbol: '₹',
        currencyDecimals: 2,
        taxMode: 'GST',
        invoiceTitle: 'GST TAX INVOICE',
        subtitle: 'Tax Invoice under Goods and Services Tax Act',
        supportsTax: true,
        supportsArabic: false,
        dateFormat: 'DD/MM/YYYY',
        fields: {
            sellerTaxIdLabel: 'GSTIN',
            buyerTaxIdLabel: 'Customer GSTIN',
            supplyDate: true,
            placeOfSupply: true,
            reverseCharge: true,
            hsnSac: true,
            commercialRegistration: false,
            mrpColumn: true,
        },
        paymentMethods: ['Cash', 'Card', 'UPI', 'Bank Transfer'],
        visualTheme: {
            primaryColor: '#0f172a',
            secondaryColor: '#2563eb',
            accentColor: '#059669',
            lightCardBg: '#f8fafc',
            borderColor: '#dce7f3'
        }
    },
    AE: {
        country: 'AE',
        countryName: 'United Arab Emirates',
        currency: 'AED',
        currencySymbol: 'AED',
        currencyDecimals: 2,
        taxMode: 'VAT',
        invoiceTitle: 'TAX INVOICE',
        invoiceTitleArabic: 'فاتورة ضريبية',
        subtitle: 'Tax Invoice under UAE Federal Decree-Law',
        supportsTax: true,
        supportsArabic: true,
        dateFormat: 'DD/MM/YYYY',
        fields: {
            sellerTaxIdLabel: 'TRN',
            buyerTaxIdLabel: 'Customer TRN',
            supplyDate: true,
            placeOfSupply: false,
            reverseCharge: true,
            hsnSac: false,
            commercialRegistration: false,
            mrpColumn: false,
        },
        paymentMethods: ['Cash', 'Card', 'Bank Transfer', 'Wallet'],
        visualTheme: {
            primaryColor: '#0f172a',
            secondaryColor: '#2563eb',
            accentColor: '#d97706',
            lightCardBg: '#f8fafc',
            borderColor: '#dce7f3'
        }
    },
    KW: {
        country: 'KW',
        countryName: 'Kuwait',
        currency: 'KWD',
        currencySymbol: 'KWD',
        currencyDecimals: 3,
        taxMode: 'NONE',
        invoiceTitle: 'TAX INVOICE',
        invoiceTitleArabic: 'فاتورة ضريبية',
        subtitle: 'Simpler. Smarter. Together.',
        supportsTax: false,
        supportsArabic: true,
        dateFormat: 'DD/MM/YYYY',
        fields: {
            sellerTaxIdLabel: 'CR No.',
            buyerTaxIdLabel: 'Civil ID / CR',
            supplyDate: true,
            placeOfSupply: false,
            reverseCharge: false,
            hsnSac: false,
            commercialRegistration: true,
            mrpColumn: false,
        },
        paymentMethods: ['Cash', 'Card', 'KNet', 'Bank Transfer'],
        visualTheme: {
            primaryColor: '#0f172a',
            secondaryColor: '#2563eb',
            accentColor: '#4f46e5',
            lightCardBg: '#f8fafc',
            borderColor: '#dce7f3'
        }
    }
};

const getCountryConfig = (countryCode = 'AE') => {
    const code = (countryCode || 'AE').toUpperCase();
    return COUNTRY_CONFIGS[code] || COUNTRY_CONFIGS['AE'];
};

const INDIAN_STATES = [
    { code: '01', name: 'Jammu and Kashmir' },
    { code: '02', name: 'Himachal Pradesh' },
    { code: '03', name: 'Punjab' },
    { code: '04', name: 'Chandigarh' },
    { code: '05', name: 'Uttarakhand' },
    { code: '06', name: 'Haryana' },
    { code: '07', name: 'Delhi' },
    { code: '08', name: 'Rajasthan' },
    { code: '09', name: 'Uttar Pradesh' },
    { code: '10', name: 'Bihar' },
    { code: '11', name: 'Sikkim' },
    { code: '12', name: 'Arunachal Pradesh' },
    { code: '13', name: 'Nagaland' },
    { code: '14', name: 'Manipur' },
    { code: '15', name: 'Mizoram' },
    { code: '16', name: 'Tripura' },
    { code: '17', name: 'Meghalaya' },
    { code: '18', name: 'Assam' },
    { code: '19', name: 'West Bengal' },
    { code: '20', name: 'Jharkhand' },
    { code: '21', name: 'Odisha' },
    { code: '22', name: 'Chhattisgarh' },
    { code: '23', name: 'Madhya Pradesh' },
    { code: '24', name: 'Gujarat' },
    { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
    { code: '27', name: 'Maharashtra' },
    { code: '29', name: 'Karnataka' },
    { code: '30', name: 'Goa' },
    { code: '31', name: 'Lakshadweep' },
    { code: '32', name: 'Kerala' },
    { code: '33', name: 'Tamil Nadu' },
    { code: '34', name: 'Puducherry' },
    { code: '35', name: 'Andaman and Nicobar Islands' },
    { code: '36', name: 'Telangana' },
    { code: '37', name: 'Andhra Pradesh' },
    { code: '38', name: 'Ladakh' },
    { code: '97', name: 'Other Territory' }
];

const STATE_ALIASES = {
    'jammu & kashmir': 'Jammu and Kashmir',
    'j&k': 'Jammu and Kashmir',
    'nct of delhi': 'Delhi',
    'new delhi': 'Delhi',
    'orissa': 'Odisha',
    'pondicherry': 'Puducherry',
    'uttaranchal': 'Uttarakhand',
    'andaman & nicobar islands': 'Andaman and Nicobar Islands',
    'andaman and nicobar': 'Andaman and Nicobar Islands',
    'dadra & nagar haveli and daman & diu': 'Dadra and Nagar Haveli and Daman and Diu',
    'dadra and nagar haveli': 'Dadra and Nagar Haveli and Daman and Diu',
    'daman and diu': 'Dadra and Nagar Haveli and Daman and Diu'
};

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractStateFromGSTIN(gstin) {
    if (!gstin || typeof gstin !== 'string') return null;
    const clean = gstin.trim().toUpperCase();
    if (!/^\d{2}/.test(clean)) return null;
    const code = clean.slice(0, 2);
    const found = INDIAN_STATES.find(s => s.code === code);
    return found ? { state: found.name, code: found.code } : null;
}

function resolveIndianState(stateInput, codeInput) {
    if (!stateInput && !codeInput) {
        return { state: '', code: '', valid: false };
    }

    if (codeInput !== undefined && codeInput !== null && String(codeInput).trim() !== '') {
        const cleanCode = String(codeInput).trim().padStart(2, '0');
        const foundByCode = INDIAN_STATES.find(s => s.code === cleanCode);
        if (!foundByCode) {
            return { state: '', code: '', valid: false, invalidCode: cleanCode };
        }
        if (stateInput && String(stateInput).trim()) {
            const nameMatch = resolveIndianState(stateInput, '');
            if (nameMatch.valid && nameMatch.code !== foundByCode.code) {
                return { state: '', code: '', valid: false, ambiguous: true };
            }
        }
        return { state: foundByCode.name, code: foundByCode.code, valid: true };
    }

    if (stateInput && typeof stateInput === 'string') {
        const norm = stateInput.trim().toLowerCase().replace(/\s+/g, ' ');
        if (!norm) return { state: '', code: '', valid: false };

        const canonicalAlias = STATE_ALIASES[norm];
        const exactTarget = canonicalAlias ? canonicalAlias.toLowerCase() : norm;
        const exactMatch = INDIAN_STATES.find(s => s.name.toLowerCase() === exactTarget);
        if (exactMatch) {
            return { state: exactMatch.name, code: exactMatch.code, valid: true };
        }

        // Strict word-boundary matching for addresses (longest state names checked first)
        const candidates = [
            ...INDIAN_STATES.map(s => ({ pattern: s.name, target: s })),
            ...Object.entries(STATE_ALIASES).map(([alias, canonical]) => ({
                pattern: alias,
                target: INDIAN_STATES.find(s => s.name === canonical)
            }))
        ].filter(c => c.target).sort((a, b) => b.pattern.length - a.pattern.length);

        const matchedCodes = new Map();
        for (const c of candidates) {
            const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(c.pattern.toLowerCase())}(?:$|[^a-z0-9])`, 'i');
            if (re.test(norm)) {
                matchedCodes.set(c.target.code, c.target);
            }
        }

        if (matchedCodes.size === 1) {
            const only = Array.from(matchedCodes.values())[0];
            return { state: only.name, code: only.code, valid: true };
        }
        if (matchedCodes.size > 1) {
            return { state: '', code: '', valid: false, ambiguous: true };
        }

        return { state: '', code: '', valid: false, unresolved: true };
    }

    return { state: '', code: '', valid: false };
}

function resolveTransactionPlaceOfSupply({
    shop = {},
    sellerState = '',
    buyerState = '',
    buyerCode = '',
    buyerTaxId = '',
    buyerAddress = '',
    isCounterSale = false
}) {
    // 1. Resolve seller state unambiguously
    const gstinSeller = extractStateFromGSTIN(shop.gstin);
    const explicitSeller = (shop.state || sellerState) ? resolveIndianState(shop.state || sellerState) : { valid: false };
    const addressSeller = (!explicitSeller.valid && shop.address) ? resolveIndianState(shop.address) : { valid: false };

    let resolvedSeller = null;
    if (explicitSeller.valid) {
        if (gstinSeller && gstinSeller.code !== explicitSeller.code) {
            return { valid: false, error: `Shop state (${explicitSeller.state}) conflicts with Shop GSTIN state code (${gstinSeller.code}). Update Profile settings.` };
        }
        resolvedSeller = explicitSeller;
    } else if (gstinSeller) {
        resolvedSeller = { ...gstinSeller, valid: true };
    } else if (addressSeller.valid) {
        resolvedSeller = addressSeller;
    } else {
        return { valid: false, error: 'Shop state or valid GSTIN must be configured in Profile to determine CGST/SGST vs IGST.' };
    }

    // 2. Resolve buyer Place of Supply unambiguously
    let resolvedBuyer = null;

    if ((buyerState && String(buyerState).trim()) || (buyerCode && String(buyerCode).trim())) {
        const res = resolveIndianState(buyerState, buyerCode);
        if (!res.valid) {
            return { valid: false, seller: resolvedSeller, error: res.ambiguous ? 'Ambiguous buyer state in Place of Supply.' : 'Invalid or unrecognized buyer Place of Supply state.' };
        }
        resolvedBuyer = res;
    }

    if (buyerTaxId && String(buyerTaxId).trim()) {
        const gstinBuyer = extractStateFromGSTIN(buyerTaxId);
        if (!gstinBuyer) {
            return { valid: false, seller: resolvedSeller, error: 'Customer GSTIN does not start with a valid 2-digit Indian state code.' };
        }
        if (resolvedBuyer && resolvedBuyer.code !== gstinBuyer.code) {
            return { valid: false, seller: resolvedSeller, error: `Customer GSTIN state (${gstinBuyer.state}) conflicts with billing state (${resolvedBuyer.state}).` };
        }
        resolvedBuyer = { ...gstinBuyer, valid: true };
    }

    if (!resolvedBuyer && buyerAddress && String(buyerAddress).trim()) {
        const addrBuyer = resolveIndianState(buyerAddress);
        if (!addrBuyer.valid) {
            return {
                valid: false,
                seller: resolvedSeller,
                error: addrBuyer.ambiguous
                    ? 'Multiple Indian states detected in Billing Address. Please clarify the billing state.'
                    : 'Billing Address is missing a recognizable Indian state name (required to determine CGST/SGST vs IGST).'
            };
        }
        resolvedBuyer = addrBuyer;
    }

    if (!resolvedBuyer) {
        if (isCounterSale) {
            resolvedBuyer = { ...resolvedSeller };
        } else {
            return {
                valid: false,
                seller: resolvedSeller,
                error: 'Customer Place of Supply state is missing or ambiguous; cannot assume intra-state GST.'
            };
        }
    }

    return {
        valid: true,
        seller: resolvedSeller,
        buyer: resolvedBuyer,
        isIntraState: resolvedSeller.code === resolvedBuyer.code
    };
}

module.exports = {
    COUNTRY_CONFIGS,
    getCountryConfig,
    INDIAN_STATES,
    resolveIndianState,
    extractStateFromGSTIN,
    resolveTransactionPlaceOfSupply
};

