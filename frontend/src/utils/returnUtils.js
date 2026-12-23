export function parseInvoiceListResponse(payload) {
    if (!payload) return { rows: [], meta: { total: 0, page: 1, limit: 25 } };
    const rows = Array.isArray(payload.data)
        ? payload.data
        : Array.isArray(payload.invoices)
            ? payload.invoices
            : Array.isArray(payload.rows)
                ? payload.rows
                : Array.isArray(payload)
                    ? payload
                    : [];
    const meta = payload.meta || { total: rows.length, page: 1, limit: rows.length || 25 };
    return { rows, meta };
}

export function isEligibleReturnInvoice(inv) {
    if (!inv) return false;
    return inv.status !== 'void' && inv.lifecycle_status !== 'voided' && inv.lifecycle_status !== 'draft';
}

export function matchesInvoiceSearchQuery(inv, rawQuery) {
    const q = String(rawQuery || '').trim().toLowerCase();
    if (!q) return true;

    const customerName = String(inv?.customer_name || inv?.Customer?.name || '').toLowerCase();
    const customerPhone = String(inv?.customer_phone || inv?.Customer?.phone || '').toLowerCase();
    if (customerName.includes(q) || customerPhone.includes(q)) {
        return true;
    }

    const invNumNum = Number(inv?.invoice_number);
    const rawNumStr = Number.isFinite(invNumNum) ? String(invNumNum) : String(inv?.invoice_number || '');
    const paddedNumStr = rawNumStr.padStart(4, '0');
    const formattedNumStr = `#${paddedNumStr}`;

    if (
        rawNumStr.includes(q) ||
        paddedNumStr.includes(q) ||
        formattedNumStr.includes(q) ||
        `inv-${paddedNumStr}`.includes(q) ||
        `inv-${rawNumStr}`.includes(q)
    ) {
        return true;
    }

    const m = q.match(/^(?:inv(?:oice)?[\s#-]*)?#?\s*(\d+)$/i);
    if (m) {
        const qDigits = m[1];
        const qInt = parseInt(qDigits, 10);
        const trimmed = qDigits.replace(/^0+/, '') || '0';
        const qHasLeadingZero = qDigits.length > trimmed.length;
        if (Number.isFinite(invNumNum) && invNumNum === qInt) return true;
        if (qHasLeadingZero) {
            return paddedNumStr.includes(qDigits);
        }
        return rawNumStr.includes(qDigits);
    }

    return false;
}

export function computeInvoiceReturnSummary(invoice, priorCreditNotes = [], decimals = 2) {
    if (invoice?.return_summary && (!priorCreditNotes || priorCreditNotes.length === 0)) {
        return invoice.return_summary;
    }

    const scale = Math.pow(10, decimals);
    const toMinor = (v) => Math.round((parseFloat(v) || 0) * scale);
    const fromMinor = (m) => parseFloat((m / scale).toFixed(decimals));

    const invoiceItems = Array.isArray(invoice?.items) ? invoice.items : [];
    const creditNotes = Array.isArray(priorCreditNotes) ? priorCreditNotes : [];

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

    const origGrandTotalMinor = Math.max(0, toMinor(invoice?.grand_total || 0));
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
