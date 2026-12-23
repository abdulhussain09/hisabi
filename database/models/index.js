const { sequelize } = require('../database');
const Shop = require('./Shop');
const User = require('./User');
const Product = require('./Product');
const Invoice = require('./Invoice');
const InvoiceItem = require('./InvoiceItem');
const BundleItem = require('./BundleItem');
const Category = require('./Category');
const Customer = require('./Customer');
const Supplier = require('./Supplier');
const Expense = require('./Expense');
const PurchaseOrder = require('./PurchaseOrder');
const PurchaseOrderItem = require('./PurchaseOrderItem');
const Return = require('./Return');
const StockAdjustment = require('./StockAdjustment');
const DiscountCode = require('./DiscountCode');
const SalesTarget = require('./SalesTarget');
const DuePayment = require('./DuePayment');
const SuperAdmin = require('./SuperAdmin');
const Advertisement = require('./Advertisement');
const Announcement = require('./Announcement');
const ActivityLog = require('./ActivityLog');
const InvoiceRevision = require('./InvoiceRevision');
const CreditNote = require('./CreditNote');
const CreditNoteItem = require('./CreditNoteItem');

// ─── ALL ASSOCIATIONS (single source of truth) ────────────────────────
// ... (lines omitted for brevity, but I will target specific insertion points)

// Shop ↔ User
Shop.hasMany(User, { foreignKey: 'shop_id' });
User.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });

// Shop ↔ Category
Shop.hasMany(Category, { foreignKey: 'shop_id' });
Category.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });

// Shop ↔ Product
Shop.hasMany(Product, { foreignKey: 'shop_id' });
Product.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });

// Category ↔ Product
Category.hasMany(Product, { foreignKey: 'category_id' });
Product.belongsTo(Category, { foreignKey: 'category_id' });

// Bundle (Product self-ref via BundleItem)
Product.hasMany(BundleItem, { foreignKey: 'bundle_id', as: 'bundleItems', onDelete: 'CASCADE' });
BundleItem.belongsTo(Product, { foreignKey: 'bundle_id', as: 'bundle' });
Product.hasMany(BundleItem, { foreignKey: 'product_id', as: 'componentOf', onDelete: 'RESTRICT' });
BundleItem.belongsTo(Product, { foreignKey: 'product_id', as: 'product' });

// Shop ↔ Invoice
Shop.hasMany(Invoice, { foreignKey: 'shop_id' });
Invoice.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });

// User ↔ Invoice
User.hasMany(Invoice, { foreignKey: 'user_id' });
Invoice.belongsTo(User, { foreignKey: 'user_id' });

// Invoice ↔ InvoiceItem
Invoice.hasMany(InvoiceItem, { foreignKey: 'invoice_id', as: 'items', onDelete: 'CASCADE' });
InvoiceItem.belongsTo(Invoice, { foreignKey: 'invoice_id' });

// Product ↔ InvoiceItem
Product.hasMany(InvoiceItem, { foreignKey: 'product_id' });
InvoiceItem.belongsTo(Product, { foreignKey: 'product_id' });

// Shop ↔ Customer
Shop.hasMany(Customer, { foreignKey: 'shop_id' });
Customer.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });

// Customer ↔ Invoice
Customer.hasMany(Invoice, { foreignKey: 'customer_id' });
Invoice.belongsTo(Customer, { foreignKey: 'customer_id', onDelete: 'SET NULL' });

// Shop ↔ Supplier
Shop.hasMany(Supplier, { foreignKey: 'shop_id' });
Supplier.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });

// Shop ↔ Expense
Shop.hasMany(Expense, { foreignKey: 'shop_id' });
Expense.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });

// PurchaseOrder
Shop.hasMany(PurchaseOrder, { foreignKey: 'shop_id' });
PurchaseOrder.belongsTo(Shop, { foreignKey: 'shop_id' });
Supplier.hasMany(PurchaseOrder, { foreignKey: 'supplier_id' });
PurchaseOrder.belongsTo(Supplier, { foreignKey: 'supplier_id', onDelete: 'SET NULL' });
PurchaseOrder.hasMany(PurchaseOrderItem, { foreignKey: 'order_id', as: 'items', onDelete: 'CASCADE' });
PurchaseOrderItem.belongsTo(PurchaseOrder, { foreignKey: 'order_id' });
Product.hasMany(PurchaseOrderItem, { foreignKey: 'product_id' });
PurchaseOrderItem.belongsTo(Product, { foreignKey: 'product_id', as: 'product' });

// Return
Shop.hasMany(Return, { foreignKey: 'shop_id' });
Return.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });
Product.hasMany(Return, { foreignKey: 'product_id' });
Return.belongsTo(Product, { foreignKey: 'product_id', as: 'product' });

// StockAdjustment
Shop.hasMany(StockAdjustment, { foreignKey: 'shop_id' });
StockAdjustment.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });
Product.hasMany(StockAdjustment, { foreignKey: 'product_id' });
StockAdjustment.belongsTo(Product, { foreignKey: 'product_id', as: 'product' });
User.hasMany(StockAdjustment, { foreignKey: 'adjusted_by' });
StockAdjustment.belongsTo(User, { foreignKey: 'adjusted_by', as: 'adjustedBy' });

// DiscountCode
Shop.hasMany(DiscountCode, { foreignKey: 'shop_id' });
DiscountCode.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });

// SalesTarget
Shop.hasMany(SalesTarget, { foreignKey: 'shop_id' });
SalesTarget.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });

// DuePayment
Shop.hasMany(DuePayment, { foreignKey: 'shop_id' });
DuePayment.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });
Invoice.hasMany(DuePayment, { foreignKey: 'invoice_id', as: 'payments', onDelete: 'CASCADE' });
// InvoiceRevision associations
Invoice.hasMany(InvoiceRevision, { foreignKey: 'invoice_id', as: 'revisions', onDelete: 'CASCADE' });
InvoiceRevision.belongsTo(Invoice, { foreignKey: 'invoice_id' });
User.hasMany(InvoiceRevision, { foreignKey: 'changed_by' });
InvoiceRevision.belongsTo(User, { foreignKey: 'changed_by', as: 'changedBy' });

// CreditNote & CreditNoteItem associations
Shop.hasMany(CreditNote, { foreignKey: 'shop_id' });
CreditNote.belongsTo(Shop, { foreignKey: 'shop_id', onDelete: 'CASCADE' });
Invoice.hasMany(CreditNote, { foreignKey: 'invoice_id', as: 'creditNotes', onDelete: 'RESTRICT' });
CreditNote.belongsTo(Invoice, { foreignKey: 'invoice_id', as: 'invoice' });
CreditNote.hasMany(CreditNoteItem, { foreignKey: 'credit_note_id', as: 'items', onDelete: 'CASCADE' });
CreditNoteItem.belongsTo(CreditNote, { foreignKey: 'credit_note_id' });
InvoiceItem.hasMany(CreditNoteItem, { foreignKey: 'invoice_item_id', as: 'creditNoteItems' });
CreditNoteItem.belongsTo(InvoiceItem, { foreignKey: 'invoice_item_id', as: 'invoiceItem' });
Product.hasMany(CreditNoteItem, { foreignKey: 'product_id' });
CreditNoteItem.belongsTo(Product, { foreignKey: 'product_id', as: 'product' });
User.hasMany(CreditNote, { foreignKey: 'created_by' });
CreditNote.belongsTo(User, { foreignKey: 'created_by', as: 'createdBy' });

// ─── Database Sync ────────────────────────────────────────────────────
const syncDatabase = async () => {
    try {
        // Pre-sync migrations: fix known column type issues before Sequelize alter runs
        try {
            // Fix: shops.plan VARCHAR -> ENUM cast (PostgreSQL cannot auto-cast default)
            await sequelize.query(`
                DO $$
                BEGIN
                    -- Only migrate if the column is still VARCHAR (not already an enum)
                    IF EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_name = 'shops' AND column_name = 'plan'
                        AND data_type = 'character varying'
                    ) THEN
                        -- Ensure the enum type exists
                        BEGIN
                            CREATE TYPE "public"."enum_shops_plan" AS ENUM ('free', 'gold', 'premium');
                        EXCEPTION WHEN duplicate_object THEN NULL;
                        END;

                        -- Drop default, cast type, restore default
                        ALTER TABLE "shops" ALTER COLUMN "plan" DROP DEFAULT;
                        ALTER TABLE "shops" ALTER COLUMN "plan"
                            TYPE "public"."enum_shops_plan"
                            USING "plan"::"public"."enum_shops_plan";
                        ALTER TABLE "shops" ALTER COLUMN "plan"
                            SET DEFAULT 'free'::"public"."enum_shops_plan";
                        ALTER TABLE "shops" ALTER COLUMN "plan" SET NOT NULL;
                    END IF;
                END$$;
            `);
        } catch (e) {
            // Non-fatal: log and continue so server still starts
            console.warn('Pre-sync migration warning (plan enum):', e.message);
        }

        try {
            await sequelize.query('ALTER TABLE invoices ADD COLUMN IF NOT EXISTS customer_address TEXT;');
            await sequelize.query('ALTER TABLE invoices ADD COLUMN IF NOT EXISTS customer_id UUID;');
            await sequelize.query('ALTER TABLE invoices ADD COLUMN IF NOT EXISTS qr_code_data TEXT;');
            
            // Allow NULL product_id on invoice_items for custom non-inventory items
            await sequelize.query('ALTER TABLE invoice_items ALTER COLUMN product_id DROP NOT NULL;');

            // Ensure enum_products_tax_category exists
            await sequelize.query(`
                DO $$ BEGIN
                    CREATE TYPE "public"."enum_products_tax_category" AS ENUM ('standard', 'zero_rated', 'exempt');
                EXCEPTION WHEN duplicate_object THEN NULL;
                END $$;
            `);

            // Safe columns addition for shop invoice settings & bank details
            await sequelize.query(`
                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "cr_number" VARCHAR(50);
                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "bank_name" VARCHAR(100);
                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "bank_account_number" VARCHAR(50);
                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "bank_iban_ifsc" VARCHAR(50);
                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "upi_id" VARCHAR(100);
                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "invoice_declaration" TEXT;
                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "invoice_notes" TEXT;
            `);

            // Safe column widening to DECIMAL(12,3) for KWD 3-decimal precision
            await sequelize.query(`
                ALTER TABLE "products" ALTER COLUMN "cost_price" TYPE DECIMAL(12,3);
                ALTER TABLE "products" ALTER COLUMN "selling_price" TYPE DECIMAL(12,3);
                ALTER TABLE "products" ALTER COLUMN "mrp" TYPE DECIMAL(12,3);

                ALTER TABLE "invoices" ALTER COLUMN "subtotal" TYPE DECIMAL(12,3);
                ALTER TABLE "invoices" ALTER COLUMN "tax_total" TYPE DECIMAL(12,3);
                ALTER TABLE "invoices" ALTER COLUMN "grand_total" TYPE DECIMAL(12,3);
                ALTER TABLE "invoices" ALTER COLUMN "discount" TYPE DECIMAL(12,3);
                ALTER TABLE "invoices" ALTER COLUMN "paid_amount" TYPE DECIMAL(12,3);
                ALTER TABLE "invoices" ALTER COLUMN "due_amount" TYPE DECIMAL(12,3);

                ALTER TABLE "invoice_items" ALTER COLUMN "unit_price" TYPE DECIMAL(12,3);
                ALTER TABLE "invoice_items" ALTER COLUMN "cost_price" TYPE DECIMAL(12,3);
                ALTER TABLE "invoice_items" ALTER COLUMN "line_total" TYPE DECIMAL(12,3);
                ALTER TABLE "invoice_items" ALTER COLUMN "tax_amount" TYPE DECIMAL(12,3);
                ALTER TABLE "invoice_items" ALTER COLUMN "tax_rate" TYPE DECIMAL(6,4);
            `);

            // Migration backfill for existing invoices from parent shop config
            await sequelize.query(`
                UPDATE "invoices" i
                SET 
                  "country" = COALESCE(s."country", 'AE'),
                  "currency" = COALESCE(s."currency", 'AED'),
                  "tax_mode" = CASE 
                                 WHEN s."country" = 'IN' THEN 'GST'
                                 WHEN s."country" = 'KW' THEN 'NONE'
                                 ELSE 'VAT'
                               END
                FROM "shops" s
                WHERE i."shop_id" = s."id" AND i."country" IS NULL;
            `);

            // Migration backfill for existing invoice items from product master
            await sequelize.query(`
                UPDATE "invoice_items" ii
                SET 
                  "item_name" = p."name",
                  "sku" = p."barcode",
                  "mrp" = COALESCE(ii."mrp", p."mrp")
                FROM "products" p
                WHERE ii."product_id" = p."id" AND ii."item_name" IS NULL;
            `);

            // Additive v2 GST/POS columns (non-destructive; legacy products keep NULL tax_rate/pricing_mode; legacy invoices stay calculation_version = 1)
            await sequelize.query(`
                ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "sku" VARCHAR(50);
                ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "unit" VARCHAR(20) NOT NULL DEFAULT 'PCS';
                ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "hsn_sac" VARCHAR(20);
                ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "is_bundle" BOOLEAN NOT NULL DEFAULT false;
                ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "tax_rate" DECIMAL(6,4);
                ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "tax_pricing_mode" VARCHAR(20);

                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "state" VARCHAR(100);
                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "default_tax_pricing_mode" VARCHAR(20);
                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "round_off_mode" VARCHAR(20);

                UPDATE "shops"
                SET "round_off_mode" = CASE WHEN "country" = 'IN' THEN 'nearest' ELSE 'none' END
                WHERE "round_off_mode" IS NULL;

                ALTER TABLE "shops" ALTER COLUMN "round_off_mode" SET DEFAULT 'none';

                ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "taxable_total" DECIMAL(12,3);
                ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "item_discount_total" DECIMAL(12,3) NOT NULL DEFAULT 0;
                ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "cgst_total" DECIMAL(12,3) NOT NULL DEFAULT 0;
                ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "sgst_total" DECIMAL(12,3) NOT NULL DEFAULT 0;
                ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "igst_total" DECIMAL(12,3) NOT NULL DEFAULT 0;
                ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "round_off" DECIMAL(12,3) NOT NULL DEFAULT 0;
                ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "discount_code" VARCHAR(50);
                ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "coupon_discount_amount" DECIMAL(12,3) NOT NULL DEFAULT 0;
                ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "calculation_version" INTEGER NOT NULL DEFAULT 1;

                ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "entered_unit_price" DECIMAL(12,3);
                ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "tax_pricing_mode" VARCHAR(20) NOT NULL DEFAULT 'exclusive';
                ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "is_rate_overridden" BOOLEAN NOT NULL DEFAULT false;
                ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "invoice_discount_allocated" DECIMAL(12,3) NOT NULL DEFAULT 0;
                ALTER TABLE "invoice_items" ADD COLUMN IF NOT EXISTS "rcm_tax_amount" DECIMAL(12,3) NOT NULL DEFAULT 0;

                ALTER TABLE "discount_codes" ADD COLUMN IF NOT EXISTS "tax_scope" VARCHAR(20) NOT NULL DEFAULT 'pre_tax';

                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "is_demo" BOOLEAN NOT NULL DEFAULT false;
                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "demo_invoices_used" INTEGER NOT NULL DEFAULT 0;
                ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "demo_invoice_limit" INTEGER NOT NULL DEFAULT 10;

                ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "is_demo" BOOLEAN NOT NULL DEFAULT false;

                ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "description" TEXT;
                ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "demo_catalog_key" VARCHAR(50);
                ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "demo_default_price" DECIMAL(12,3);

                CREATE UNIQUE INDEX IF NOT EXISTS "products_shop_demo_catalog_key_uidx"
                ON "products" ("shop_id", "demo_catalog_key")
                WHERE "demo_catalog_key" IS NOT NULL;
            `);
        } catch (e) {
            console.warn('Pre-sync migration notice:', e.message);
        }

        // Fix: drop duplicate unique index on users.username before Sequelize recreates it
        try {
            await sequelize.query('DROP INDEX IF EXISTS "users_username";');
        } catch { /* silent fallback */ }

        await sequelize.sync({ alter: true });
        console.log('Database synced successfully.');
    } catch (error) {
        console.error('Error syncing database:', error);
    }
};

module.exports = {
    sequelize, syncDatabase,
    Shop, User, Category, Product,
    Invoice, InvoiceItem, InvoiceRevision, BundleItem,
    Customer, Supplier, Expense,
    PurchaseOrder, PurchaseOrderItem,
    Return, StockAdjustment, DiscountCode, SalesTarget, DuePayment,
    SuperAdmin, Advertisement, Announcement, ActivityLog,
    CreditNote, CreditNoteItem
};
