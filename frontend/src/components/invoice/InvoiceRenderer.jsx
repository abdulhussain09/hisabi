import React from 'react';
import { calculateInvoice, buildViewModelFromPersistedInvoice } from '../../utils/invoiceCalculationEngine';
import IndiaInvoiceLayout from './IndiaInvoiceLayout';
import UAEInvoiceLayout from './UAEInvoiceLayout';
import KuwaitInvoiceLayout from './KuwaitInvoiceLayout';

const InvoiceRenderer = ({ invoice = {}, shop = {}, calculation: providedCalculation = null }) => {
    const country = invoice.country || shop.country || 'AE';

    const calculation = providedCalculation
        || (invoice.id || invoice._isPersisted
            ? buildViewModelFromPersistedInvoice(invoice, shop)
            : calculateInvoice({
                items: invoice.items || [],
                shop: {
                    ...shop,
                    country
                },
                globalDiscount: invoice.discount || 0,
                postTaxDiscount: invoice.post_tax_discount || 0,
                paidAmount: invoice.paid_amount || 0,
                sellerState: shop.state || invoice.seller_address_snapshot || shop.address || '',
                buyerState: invoice.place_of_supply_state || '',
                buyerCode: invoice.place_of_supply_code || '',
                buyerTaxId: invoice.buyer_tax_id || '',
                buyerAddress: invoice.customer_address || '',
                isCounterSale: Boolean(invoice.is_counter_sale),
                reverseCharge: Boolean(invoice.reverse_charge),
                strict: false
            }));

    if (country === 'IN') {
        return <IndiaInvoiceLayout invoice={invoice} shop={shop} calculation={calculation} />;
    }

    if (country === 'KW') {
        return <KuwaitInvoiceLayout invoice={invoice} shop={shop} calculation={calculation} />;
    }

    // Default: UAE Tax Invoice
    return <UAEInvoiceLayout invoice={invoice} shop={shop} calculation={calculation} />;
};

export default InvoiceRenderer;
