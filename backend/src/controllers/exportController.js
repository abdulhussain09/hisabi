const { Invoice, InvoiceItem, Product, Shop, CreditNote, CreditNoteItem } = require('../../../database/models');
const { Op } = require('sequelize');
const PDFDocument = require('pdfkit');

/**
 * Helper to generate CSV string from array of objects
 */
const jsonToCSV = (data) => {
    if (data.length === 0) return '';
    const headers = Object.keys(data[0]).join(',');
    const rows = data.map(obj =>
        Object.values(obj).map(val =>
            typeof val === 'string' ? `"${val.replace(/"/g, '""')}"` : val
        ).join(',')
    ).join('\n');
    return `${headers}\n${rows}`;
};

const exportSalesCSV = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { startDate, endDate } = req.query;

        const where = {
            shop_id,
            status: { [Op.in]: ['paid', 'partial'] },
            lifecycle_status: { [Op.notIn]: ['voided', 'draft'] }
        };
        if (startDate && endDate) {
            const start = new Date(startDate);
            start.setHours(0, 0, 0, 0);
            const end = new Date(endDate);
            end.setHours(23, 59, 59, 999);
            where.date = { [Op.between]: [start, end] };
        }

        const invoices = await Invoice.findAll({
            where,
            include: [{ model: InvoiceItem, as: 'items', include: [{ model: Product }] }],
            order: [['date', 'DESC']]
        });

        const flatData = invoices.flatMap(inv =>
            (inv.items || []).map(item => {
                const ratePct = item.tax_rate !== null && item.tax_rate !== undefined
                    ? Math.round((Number(item.tax_rate) > 1 ? Number(item.tax_rate) : Number(item.tax_rate) * 100) * 100) / 100
                    : 0;
                return {
                    InvoiceNumber: inv.invoice_number,
                    Date: new Date(inv.date || inv.created_at).toISOString().split('T')[0],
                    CustomerName: inv.customer_name || 'Walk-in Customer',
                    PlaceOfSupply: inv.place_of_supply_state || '',
                    ProductName: item.item_name || (item.Product ? item.Product.name : 'Custom Item'),
                    SKU: item.sku || (item.Product ? item.Product.sku : '') || '',
                    HSN_SAC: item.hsn_sac || '',
                    Unit: item.unit || 'PCS',
                    Quantity: item.quantity,
                    UnitPrice: item.entered_unit_price ?? item.unit_price,
                    PricingMode: item.tax_pricing_mode || 'exclusive',
                    TaxableAmount: item.taxable_amount || 0,
                    TaxRatePct: ratePct,
                    CGST: item.cgst_amount || 0,
                    SGST: item.sgst_amount || 0,
                    IGST: item.igst_amount || 0,
                    TaxAmount: item.tax_amount || 0,
                    Total: item.line_total || 0,
                    InvoiceRoundOff: inv.round_off || 0,
                    PaymentStatus: inv.status,
                    TotalInvoiceAmount: inv.grand_total
                };
            })
        );

        const csv = jsonToCSV(flatData);
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename=sales_report_${new Date().toISOString().split('T')[0]}.csv`);
        res.status(200).send(csv);

    } catch (error) {
        console.error('Export CSV Error:', error);
        res.status(500).json({ error: 'Failed to export CSV' });
    }
};

const exportSalesPDF = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { startDate, endDate } = req.query;

        const shop = await Shop.findByPk(shop_id);
        const where = { shop_id };
        if (startDate && endDate) {
            where.created_at = { [Op.between]: [new Date(startDate), new Date(endDate)] };
        }

        const invoices = await Invoice.findAll({
            where,
            order: [['created_at', 'DESC']]
        });

        const doc = new PDFDocument({ margin: 50 });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename=sales_report_${new Date().toISOString().split('T')[0]}.pdf`);
        doc.pipe(res);

        // Header
        doc.fontSize(20).text(shop.name, { align: 'center' });
        doc.fontSize(10).text('Sales Report', { align: 'center' }).moveDown();
        if (startDate && endDate) {
            doc.text(`Period: ${startDate} to ${endDate}`, { align: 'center' }).moveDown();
        }

        doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
        doc.moveDown();

        // Table Header
        const tableTop = doc.y;
        doc.font('Helvetica-Bold');
        doc.text('Inv #', 50, tableTop);
        doc.text('Date', 120, tableTop);
        doc.text('Customer', 200, tableTop);
        doc.text('Status', 350, tableTop);
        doc.text('Amount', 450, tableTop, { align: 'right' });
        doc.font('Helvetica');
        doc.moveDown();

        // Table Rows
        invoices.forEach(inv => {
            const y = doc.y;
            if (y > 700) doc.addPage();
            doc.text(inv.invoice_number, 50, doc.y);
            doc.text(inv.created_at.toISOString().split('T')[0], 120, doc.y);
            doc.text(inv.customer_name || 'Walking Customer', 200, doc.y, { width: 140 });
            doc.text(inv.status, 350, doc.y);
            doc.text(`${shop.currency} ${inv.grand_total}`, 450, doc.y, { align: 'right' });
            doc.moveDown();
        });

        // Footer
        const totalSales = invoices.reduce((sum, inv) => sum + Number(inv.grand_total), 0);
        doc.moveDown().font('Helvetica-Bold');
        doc.text(`Total Sales: ${shop.currency} ${totalSales.toFixed(2)}`, { align: 'right' });

        doc.end();

    } catch (error) {
        console.error('Export PDF Error:', error);
        res.status(500).json({ error: 'Failed to export PDF' });
    }
};

const exportTaxSummaryCSV = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const { startDate, endDate } = req.query;

        const invWhere = {
            shop_id,
            status: { [Op.in]: ['paid', 'partial'] },
            lifecycle_status: { [Op.notIn]: ['voided', 'draft'] }
        };
        if (startDate && endDate) {
            const start = new Date(startDate);
            start.setHours(0, 0, 0, 0);
            const end = new Date(endDate);
            end.setHours(23, 59, 59, 999);
            invWhere.date = { [Op.between]: [start, end] };
        }

        const invoices = await Invoice.findAll({
            where: invWhere,
            include: [{ model: InvoiceItem, as: 'items' }],
            order: [['date', 'DESC']]
        });

        const cnWhere = { shop_id };
        if (startDate && endDate) {
            cnWhere.return_date = { [Op.between]: [startDate, endDate] };
        }
        const creditNotes = await CreditNote.findAll({
            where: cnWhere,
            include: [{ model: CreditNoteItem, as: 'items' }],
            order: [['return_date', 'DESC']]
        });

        const rows = [];
        for (const inv of invoices) {
            for (const item of inv.items || []) {
                const ratePct = Math.round((Number(item.tax_rate || 0) > 1 ? Number(item.tax_rate) : Number(item.tax_rate || 0) * 100) * 100) / 100;
                rows.push({
                    DocumentType: 'INVOICE',
                    DocumentNumber: `#${inv.invoice_number}`,
                    Date: new Date(inv.date || inv.created_at).toISOString().split('T')[0],
                    PlaceOfSupply: inv.place_of_supply_state || '',
                    HSN_SAC: item.hsn_sac || '',
                    ItemName: item.item_name || 'Item',
                    Quantity: item.quantity,
                    TaxRatePct: ratePct,
                    TaxableValue: parseFloat(item.taxable_amount || 0).toFixed(2),
                    CGST: parseFloat(item.cgst_amount || 0).toFixed(2),
                    SGST: parseFloat(item.sgst_amount || 0).toFixed(2),
                    IGST: parseFloat(item.igst_amount || 0).toFixed(2),
                    TotalTax: parseFloat(item.tax_amount || 0).toFixed(2),
                    LineTotal: parseFloat(item.line_total || 0).toFixed(2)
                });
            }
        }
        for (const cn of creditNotes) {
            for (const item of cn.items || []) {
                const ratePct = Math.round((Number(item.tax_rate || 0) > 1 ? Number(item.tax_rate) : Number(item.tax_rate || 0) * 100) * 100) / 100;
                rows.push({
                    DocumentType: 'CREDIT_NOTE',
                    DocumentNumber: cn.credit_note_number,
                    Date: cn.return_date,
                    PlaceOfSupply: cn.place_of_supply_state || '',
                    HSN_SAC: item.hsn_sac || '',
                    ItemName: item.item_name || 'Item',
                    Quantity: -Number(item.quantity || 0),
                    TaxRatePct: ratePct,
                    TaxableValue: (-parseFloat(item.taxable_amount || 0)).toFixed(2),
                    CGST: (-parseFloat(item.cgst_amount || 0)).toFixed(2),
                    SGST: (-parseFloat(item.sgst_amount || 0)).toFixed(2),
                    IGST: (-parseFloat(item.igst_amount || 0)).toFixed(2),
                    TotalTax: (-parseFloat(item.tax_amount || 0)).toFixed(2),
                    LineTotal: (-parseFloat(item.line_total || 0)).toFixed(2)
                });
            }
        }

        const csv = jsonToCSV(rows);
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename=gst_tax_register_${new Date().toISOString().split('T')[0]}.csv`);
        res.status(200).send(csv);
    } catch (error) {
        console.error('Export Tax Summary CSV Error:', error);
        res.status(500).json({ error: 'Failed to export tax summary CSV' });
    }
};

module.exports = { exportSalesCSV, exportSalesPDF, exportTaxSummaryCSV };
