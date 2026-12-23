const assert = require('assert');

/**
 * Authoritative Owner-Controlled Demo Account & 7-Product Catalogue Definition.
 *
 * Owner/developer rules:
 * - Edit entries below to update demo products across demo provisioning runs.
 * - Do NOT fabricate legally sensitive business data (GSTIN, TRN, CR, Shop State, or Address).
 * - Demo users cannot modify protected product metadata, add/delete products, or alter shop identity.
 */

const DEMO_DEFAULT_USERNAME = 'demo_user';
const DEMO_DEFAULT_PASSWORD = process.env.DEMO_ACCOUNT_PASSWORD || 'DemoPass123!';
const DEMO_DEFAULT_SHOP_NAME = 'Demo Retail Store';
const DEMO_INVOICE_LIFETIME_LIMIT = 10;

const DEMO_COUNTRY_DEFAULTS = {
    IN: {
        country: 'IN',
        currency: 'INR',
        vat_enabled: false,
        gst_enabled: true,
        default_tax_pricing_mode: 'inclusive',
        round_off_mode: 'nearest'
    },
    AE: {
        country: 'AE',
        currency: 'AED',
        vat_enabled: true,
        gst_enabled: false,
        default_tax_pricing_mode: 'inclusive',
        round_off_mode: 'none'
    },
    KW: {
        country: 'KW',
        currency: 'KWD',
        vat_enabled: false,
        gst_enabled: false,
        default_tax_pricing_mode: 'exclusive',
        round_off_mode: 'none'
    }
};

const DEMO_SHOP_CONFIG = {
    name: DEMO_DEFAULT_SHOP_NAME,
    country: 'AE',
    currency: 'AED',
    vat_enabled: true,
    gst_enabled: false,
    default_tax_pricing_mode: 'inclusive',
    round_off_mode: 'none',
    plan: 'free',
    brand_color: '#2563eb',
    demo_invoice_limit: DEMO_INVOICE_LIFETIME_LIMIT
};

const DEMO_PRODUCTS = [
    {
        demo_catalog_key: 'demo_item_1',
        name: 'Logitech M331 Silent Wireless Mouse',
        description: 'Silent optical wireless mouse with 2.4GHz nano USB receiver and long battery life',
        category_name: 'Electronics',
        sku: 'DEMO-EL-101',
        barcode: '8901001001011',
        unit: 'PCS',
        cost_price: 950,
        selling_price: 1299,
        mrp: 1595,
        stock_quantity: 250,
        hsn_sac: '8471',
        regionalTax: {
            IN: { tax_category: 'standard', tax_rate: 0.18, tax_pricing_mode: 'inclusive', hsn_sac: '8471' },
            AE: { tax_category: 'standard', tax_rate: 0.05, tax_pricing_mode: 'inclusive', hsn_sac: null },
            KW: { tax_category: 'zero_rated', tax_rate: 0, tax_pricing_mode: 'exclusive', hsn_sac: null }
        }
    },
    {
        demo_catalog_key: 'demo_item_2',
        name: 'Anker USB-C 7-in-1 Multiport Hub',
        description: 'Aluminum Type-C docking adapter with 4K HDMI, SD/TF slots, and 100W PD charging',
        category_name: 'Electronics',
        sku: 'DEMO-EL-102',
        barcode: '8901001001028',
        unit: 'PCS',
        cost_price: 1800,
        selling_price: 2500,
        mrp: 3299,
        stock_quantity: 180,
        hsn_sac: '8517',
        regionalTax: {
            IN: { tax_category: 'standard', tax_rate: 0.18, tax_pricing_mode: 'exclusive', hsn_sac: '8517' },
            AE: { tax_category: 'standard', tax_rate: 0.05, tax_pricing_mode: 'exclusive', hsn_sac: null },
            KW: { tax_category: 'zero_rated', tax_rate: 0, tax_pricing_mode: 'exclusive', hsn_sac: null }
        }
    },
    {
        demo_catalog_key: 'demo_item_3',
        name: 'Prestige Electric Stainless Kettle 1.5L',
        description: '1500W rapid-boil cordless stainless steel kettle with auto shut-off safety',
        category_name: 'Home Appliances',
        sku: 'DEMO-HA-201',
        barcode: '8901001002018',
        unit: 'PCS',
        cost_price: 1050,
        selling_price: 1495,
        mrp: 1895,
        stock_quantity: 120,
        hsn_sac: '8516',
        regionalTax: {
            IN: { tax_category: 'standard', tax_rate: 0.18, tax_pricing_mode: 'inclusive', hsn_sac: '8516' },
            AE: { tax_category: 'standard', tax_rate: 0.05, tax_pricing_mode: 'inclusive', hsn_sac: null },
            KW: { tax_category: 'zero_rated', tax_rate: 0, tax_pricing_mode: 'exclusive', hsn_sac: null }
        }
    },
    {
        demo_catalog_key: 'demo_item_4',
        name: 'JK Copier A4 Paper Ream (500 Sheets)',
        description: 'High-brightness 75 GSM multifunction A4 copy paper box for laser and inkjet printers',
        category_name: 'Office Supplies',
        sku: 'DEMO-OS-301',
        barcode: '8901001003015',
        unit: 'BOX',
        cost_price: 240,
        selling_price: 320,
        mrp: 360,
        stock_quantity: 400,
        hsn_sac: '4802',
        regionalTax: {
            IN: { tax_category: 'standard', tax_rate: 0.12, tax_pricing_mode: 'inclusive', hsn_sac: '4802' },
            AE: { tax_category: 'standard', tax_rate: 0.05, tax_pricing_mode: 'inclusive', hsn_sac: null },
            KW: { tax_category: 'zero_rated', tax_rate: 0, tax_pricing_mode: 'exclusive', hsn_sac: null }
        }
    },
    {
        demo_catalog_key: 'demo_item_5',
        name: 'Kashmir Valley Raw Multiflora Honey 500g',
        description: 'Pure unprocessed natural wildflower honey packed in food-grade glass jar',
        category_name: 'Food & Staples',
        sku: 'DEMO-FS-401',
        barcode: '8901001004012',
        unit: 'PCS',
        cost_price: 290,
        selling_price: 425,
        mrp: 495,
        stock_quantity: 300,
        hsn_sac: '0409',
        regionalTax: {
            IN: { tax_category: 'standard', tax_rate: 0.05, tax_pricing_mode: 'inclusive', hsn_sac: '0409' },
            AE: { tax_category: 'standard', tax_rate: 0.05, tax_pricing_mode: 'inclusive', hsn_sac: null },
            KW: { tax_category: 'zero_rated', tax_rate: 0, tax_pricing_mode: 'exclusive', hsn_sac: null }
        }
    },
    {
        demo_catalog_key: 'demo_item_6',
        name: 'Dual-Display Gas Spring Monitor Arm',
        description: 'Heavy-duty VESA articulating desk monitor mount supporting dual 17-32 inch displays',
        category_name: 'Office Equipment',
        sku: 'DEMO-OE-501',
        barcode: '8901001005019',
        unit: 'SET',
        cost_price: 3400,
        selling_price: 4800,
        mrp: 5999,
        stock_quantity: 90,
        hsn_sac: '8528',
        regionalTax: {
            IN: { tax_category: 'standard', tax_rate: 0.28, tax_pricing_mode: 'inclusive', hsn_sac: '8528' },
            AE: { tax_category: 'standard', tax_rate: 0.05, tax_pricing_mode: 'inclusive', hsn_sac: null },
            KW: { tax_category: 'zero_rated', tax_rate: 0, tax_pricing_mode: 'exclusive', hsn_sac: null }
        }
    },
    {
        demo_catalog_key: 'demo_item_7',
        name: 'Royal Heritage Basmati Rice 5kg Pack',
        description: 'Aged extra-long grain aromatic unbranded basmati rice in 5kg sealed pack',
        category_name: 'Food & Staples',
        sku: 'DEMO-FS-402',
        barcode: '8901001004029',
        unit: 'PKT',
        cost_price: 460,
        selling_price: 620,
        mrp: 680,
        stock_quantity: 350,
        hsn_sac: '1006',
        regionalTax: {
            IN: { tax_category: 'zero_rated', tax_rate: 0, tax_pricing_mode: 'inclusive', hsn_sac: '1006' },
            AE: { tax_category: 'zero_rated', tax_rate: 0, tax_pricing_mode: 'inclusive', hsn_sac: null },
            KW: { tax_category: 'zero_rated', tax_rate: 0, tax_pricing_mode: 'exclusive', hsn_sac: null }
        }
    }
];

// Startup invariants for owner-controlled catalogue
assert.strictEqual(DEMO_PRODUCTS.length, 7, 'Demo catalogue must contain exactly 7 products');
assert.strictEqual(new Set(DEMO_PRODUCTS.map((p) => p.demo_catalog_key)).size, 7, 'Demo catalog keys must be unique');
assert.strictEqual(new Set(DEMO_PRODUCTS.map((p) => p.sku)).size, 7, 'Demo SKUs must be unique');
assert.strictEqual(new Set(DEMO_PRODUCTS.map((p) => p.barcode)).size, 7, 'Demo barcodes must be unique');

const DEMO_PRODUCT_KEYS = DEMO_PRODUCTS.map((p) => p.demo_catalog_key);
const DEMO_PRODUCTS_BY_KEY = new Map(DEMO_PRODUCTS.map((p) => [p.demo_catalog_key, p]));

function getDemoCountryDefaults(countryCode = 'AE') {
    const code = String(countryCode || 'AE').toUpperCase();
    return DEMO_COUNTRY_DEFAULTS[code] || DEMO_COUNTRY_DEFAULTS.AE;
}

function getDemoProductTaxForCountry(productCfg, countryCode = 'AE') {
    const code = String(countryCode || 'AE').toUpperCase();
    return (productCfg?.regionalTax && productCfg.regionalTax[code])
        || productCfg?.regionalTax?.AE
        || { tax_category: 'standard', tax_rate: 0, tax_pricing_mode: 'exclusive', hsn_sac: productCfg?.hsn_sac || null };
}

module.exports = {
    DEMO_DEFAULT_USERNAME,
    DEMO_DEFAULT_PASSWORD,
    DEMO_DEFAULT_SHOP_NAME,
    DEMO_INVOICE_LIFETIME_LIMIT,
    DEMO_COUNTRY_DEFAULTS,
    DEMO_SHOP_CONFIG,
    DEMO_PRODUCTS,
    DEMO_PRODUCT_KEYS,
    DEMO_PRODUCTS_BY_KEY,
    getDemoCountryDefaults,
    getDemoProductTaxForCountry
};
