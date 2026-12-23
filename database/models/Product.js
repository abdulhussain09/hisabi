const { DataTypes } = require('sequelize');
const { sequelize } = require('../database');
const Shop = require('./Shop');

const Product = sequelize.define('Product', {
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
    name: {
        type: DataTypes.STRING(100),
        allowNull: false
    },
    description: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    barcode: {
        type: DataTypes.STRING(50),
        allowNull: true
    },
    sku: {
        type: DataTypes.STRING(50),
        allowNull: true
    },
    unit: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: 'PCS'
    },
    hsn_sac: {
        type: DataTypes.STRING(20),
        allowNull: true
    },
    is_bundle: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false
    },
    cost_price: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    selling_price: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: false,
        defaultValue: 0
    },
    stock_quantity: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0
    },
    image_path: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    category_id: {
        type: DataTypes.UUID,
        allowNull: true, // Allow null initially for migration or uncategorized items
        references: {
            model: 'categories',
            key: 'id'
        }
    },
    mrp: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: true
    },
    tax_category: {
        type: DataTypes.ENUM('standard', 'zero_rated', 'exempt'),
        allowNull: false,
        defaultValue: 'standard'
    },
    tax_rate: {
        type: DataTypes.DECIMAL(6, 4),
        allowNull: true // Nullable to avoid destructive backfill on legacy products
    },
    tax_pricing_mode: {
        type: DataTypes.STRING(20),
        allowNull: true // 'inclusive' | 'exclusive'; null requires explicit config on taxable items
    },
    demo_catalog_key: {
        type: DataTypes.STRING(50),
        allowNull: true
    },
    demo_default_price: {
        type: DataTypes.DECIMAL(12, 3),
        allowNull: true
    }
}, {
    tableName: 'products',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    indexes: [
        {
            fields: ['shop_id', 'barcode']
        },
        {
            fields: ['shop_id', 'demo_catalog_key']
        }
    ]
});

// Associations defined centrally in models/index.js

module.exports = Product;

