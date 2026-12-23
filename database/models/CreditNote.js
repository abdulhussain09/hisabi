const { DataTypes } = require('sequelize');
const { sequelize } = require('../database');
const Shop = require('./Shop');
const Invoice = require('./Invoice');
const User = require('./User');

const CreditNote = sequelize.define('CreditNote', {
    id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true
    },
    shop_id: {
        type: DataTypes.UUID,
        allowNull: false,
        references: {
            model: Shop,
            key: 'id'
        }
    },
    invoice_id: {
        type: DataTypes.UUID,
        allowNull: false,
        references: {
            model: Invoice,
            key: 'id'
        }
    },
    credit_note_number: {
        type: DataTypes.STRING(50),
        allowNull: false
    },
    idempotency_key: {
        type: DataTypes.STRING(100),
        allowNull: true
    },
    return_date: {
        type: DataTypes.DATEONLY,
        allowNull: false,
        defaultValue: DataTypes.NOW
    },
    reason: {
        type: DataTypes.STRING(255),
        allowNull: true
    },
    country: {
        type: DataTypes.STRING(2),
        allowNull: false,
        defaultValue: 'AE'
    },
    currency: {
        type: DataTypes.STRING(10),
        allowNull: false,
        defaultValue: 'AED'
    },
    tax_mode: {
        type: DataTypes.STRING(10),
        allowNull: false,
        defaultValue: 'VAT'
    },
    place_of_supply_state: {
        type: DataTypes.STRING(100),
        allowNull: true
    },
    place_of_supply_code: {
        type: DataTypes.STRING(10),
        allowNull: true
    },
    taxable_total: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    tax_total: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    cgst_total: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    sgst_total: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    igst_total: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    vat_total: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    round_off: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    total_refund: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    refund_method: {
        type: DataTypes.STRING(50),
        allowNull: false,
        defaultValue: 'cash' // 'cash' | 'card' | 'upi' | 'bank_transfer' | 'due_adjustment'
    },
    created_by: {
        type: DataTypes.UUID,
        allowNull: true,
        references: {
            model: User,
            key: 'id'
        }
    }
}, {
    tableName: 'credit_notes',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false
});

module.exports = CreditNote;
