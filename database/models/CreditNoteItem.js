const { DataTypes } = require('sequelize');
const { sequelize } = require('../database');
const CreditNote = require('./CreditNote');
const InvoiceItem = require('./InvoiceItem');
const Product = require('./Product');

const CreditNoteItem = sequelize.define('CreditNoteItem', {
    id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true
    },
    credit_note_id: {
        type: DataTypes.UUID,
        allowNull: false,
        references: {
            model: CreditNote,
            key: 'id'
        }
    },
    invoice_item_id: {
        type: DataTypes.UUID,
        allowNull: false,
        references: {
            model: InvoiceItem,
            key: 'id'
        }
    },
    product_id: {
        type: DataTypes.UUID,
        allowNull: true,
        references: {
            model: Product,
            key: 'id'
        }
    },
    item_name: {
        type: DataTypes.STRING(200),
        allowNull: false
    },
    sku: {
        type: DataTypes.STRING(50),
        allowNull: true
    },
    hsn_sac: {
        type: DataTypes.STRING(20),
        allowNull: true
    },
    unit: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: 'PCS'
    },
    quantity: {
        type: DataTypes.INTEGER,
        allowNull: false
    },
    unit_price: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false
    },
    tax_pricing_mode: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: 'exclusive'
    },
    tax_rate: {
        type: DataTypes.DECIMAL(6, 4),
        allowNull: false,
        defaultValue: 0
    },
    taxable_amount: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    tax_amount: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    cgst_amount: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    sgst_amount: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    igst_amount: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    line_total: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    }
}, {
    tableName: 'credit_note_items',
    timestamps: false
});

module.exports = CreditNoteItem;
