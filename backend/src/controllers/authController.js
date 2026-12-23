const Joi = require('joi');
const { Op } = require('sequelize');
const { sequelize } = require('../../../database/database');
const { Shop, User, Invoice } = require('../../../database/models');
const { hashPassword, comparePassword } = require('../utils/hash');
const { generateToken } = require('../utils/token');
const uploadMiddleware = require('../middleware/upload');
const { DEMO_DEFAULT_USERNAME, DEMO_DEFAULT_PASSWORD, DEMO_SHOP_CONFIG } = require('../config/demoCatalog');
const { getDemoUsageSummary, provisionDemoCatalog, applyDemoRegionSettings } = require('../services/demoService');
const { DEMO_PROTECTED_PROFILE_FIELDS } = require('../middleware/demoGuard');

const toBooleanFlag = (val) => val === true || val === 'true';

const formatShopResponse = (shop) => ({
    id: shop.id,
    name: shop.name,
    address: shop.address,
    state: shop.state,
    phone: shop.phone,
    email: shop.email,
    trn: shop.trn,
    gstin: shop.gstin,
    cr_number: shop.cr_number,
    bank_name: shop.bank_name,
    bank_account_number: shop.bank_account_number,
    bank_iban_ifsc: shop.bank_iban_ifsc,
    upi_id: shop.upi_id,
    invoice_declaration: shop.invoice_declaration,
    invoice_notes: shop.invoice_notes,
    currency: shop.currency,
    country: shop.country,
    vat_enabled: shop.vat_enabled,
    gst_enabled: shop.gst_enabled,
    default_tax_pricing_mode: shop.default_tax_pricing_mode,
    round_off_mode: shop.round_off_mode,
    plan: shop.plan,
    brand_logo: shop.brand_logo,
    brand_color: shop.brand_color,
    is_demo: Boolean(shop.is_demo),
    demo_invoices_used: Number(shop.demo_invoices_used || 0),
    demo_invoice_limit: Number(shop.demo_invoice_limit || 10),
    demo_usage: getDemoUsageSummary(shop)
});

const registerSchema = Joi.object({
    shop_name: Joi.string().required(),
    address: Joi.string().allow('', null),
    state: Joi.string().max(100).allow('', null),
    trn: Joi.string().allow('', null),
    gstin: Joi.string().length(15).allow('', null),
    country: Joi.string().valid('AE', 'KW', 'IN').default('AE'),
    currency: Joi.string().valid('AED', 'KWD', 'INR').required(),
    vat_enabled: Joi.boolean().required(),
    gst_enabled: Joi.boolean().default(false),
    default_tax_pricing_mode: Joi.string().valid('inclusive', 'exclusive').allow('', null),
    round_off_mode: Joi.string().valid('nearest', 'none').allow('', null),
    phone: Joi.string().allow('', null),
    email: Joi.string().email().allow('', null),
    username: Joi.string().min(3).max(30).required(),
    password: Joi.string().min(6).max(72).required()
});

const loginSchema = Joi.object({
    username: Joi.string().required(),
    password: Joi.string().max(72).required()
});

const createStaffSchema = Joi.object({
    username: Joi.string().min(3).max(30).required(),
    password: Joi.string().min(6).max(72).required()
});

const updateProfileSchema = Joi.object({
    username: Joi.string().min(3).max(30).allow('', null),
    password: Joi.string().min(6).max(72).allow('', null),
    shop_name: Joi.string().allow('', null),
    address: Joi.string().allow('', null),
    state: Joi.string().max(100).allow('', null),
    phone: Joi.string().allow('', null),
    email: Joi.string().email().allow('', null),
    country: Joi.string().valid('IN', 'AE', 'KW').allow('', null),
    currency: Joi.string().valid('INR', 'AED', 'KWD').allow('', null),
    vat_enabled: Joi.alternatives().try(Joi.boolean(), Joi.string().valid('true', 'false')).optional(),
    gst_enabled: Joi.alternatives().try(Joi.boolean(), Joi.string().valid('true', 'false')).optional(),
    default_tax_pricing_mode: Joi.string().valid('inclusive', 'exclusive').allow('', null),
    round_off_mode: Joi.string().valid('nearest', 'none').allow('', null),
    trn: Joi.string().allow('', null),
    gstin: Joi.string().allow('', null),
    cr_number: Joi.string().allow('', null),
    bank_name: Joi.string().allow('', null),
    bank_account_number: Joi.string().allow('', null),
    bank_iban_ifsc: Joi.string().allow('', null),
    upi_id: Joi.string().allow('', null),
    invoice_declaration: Joi.string().allow('', null),
    invoice_notes: Joi.string().allow('', null),
    brand_logo: Joi.string().allow('', null),
    brand_color: Joi.string().allow('', null)
});

const register = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const {
            shop_name,
            address,
            state,
            trn,
            gstin,
            country,
            currency,
            vat_enabled,
            gst_enabled,
            default_tax_pricing_mode,
            round_off_mode,
            phone,
            email,
            username,
            password
        } = req.body;

        // Check if username exists globally
        const existingUser = await User.findOne({ where: { username } });
        if (existingUser) {
            await t.rollback();
            return res.status(400).json({ error: 'Username already exists' });
        }

        // Check if shop name exists
        const existingShop = await Shop.findOne({ where: { name: shop_name } });
        if (existingShop) {
            await t.rollback();
            return res.status(400).json({ error: 'Shop name already exists' });
        }

        // India-specific: validate phone format (+91 followed by 10-digit mobile number)
        if (country === 'IN' && phone) {
            const indianPhoneRegex = /^\+91[6-9]\d{9}$/;
            if (!indianPhoneRegex.test(phone)) {
                await t.rollback();
                return res.status(400).json({ error: 'Indian phone must be +91 followed by 10 digits (e.g. +919876543210)' });
            }
        }

        // Create Shop
        const resolvedCountry = country || 'AE';
        const shop = await Shop.create({
            name: shop_name,
            address,
            state: state || null,
            trn,
            gstin: gstin || null,
            country: resolvedCountry,
            currency,
            vat_enabled,
            gst_enabled: gst_enabled || false,
            default_tax_pricing_mode: default_tax_pricing_mode || null,
            round_off_mode: round_off_mode || (resolvedCountry === 'IN' ? 'nearest' : 'none'),
            phone,
            email
        }, { transaction: t });

        // Hash Password
        const hashedPassword = await hashPassword(password);

        // Create Admin User
        const user = await User.create({
            shop_id: shop.id,
            username,
            password_hash: hashedPassword,
            role: 'admin'
        }, { transaction: t });

        await t.commit();

        // Generate Token
        const token = generateToken({ id: user.id, shop_id: shop.id, role: user.role });

        res.status(201).json({
            message: 'Shop registered successfully',
            token,
            user: {
                id: user.id,
                username: user.username,
                role: user.role,
                shop_id: shop.id
            },
            shop: formatShopResponse(shop)
        });
    } catch (error) {
        await t.rollback();
        console.error('Registration Error:', error);
        res.status(500).json({ error: 'Registration failed' });
    }
};

const login = async (req, res) => {
    try {
        const { username, password } = req.body;

        // Find User by username only
        const user = await User.findOne({
            where: { username }
        });

        if (!user) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        // Find Shop associated with User
        const shop = await Shop.findByPk(user.shop_id);
        if (!shop) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        // Check Password
        const isMatch = await comparePassword(password, user.password_hash);
        if (!isMatch) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        // Check if Shop is Active
        console.log(`[Login] Checking active status for Shop ${shop.id}: ${shop.active} (Type: ${typeof shop.active})`);
        if (shop.active === false || shop.active === 0 || shop.active === 'false') {
            console.warn(`[Login] Access denied for Shop ${shop.id}: Suspended`);
            return res.status(403).json({
                error: 'Account Suspended',
                message: 'Your shop access has been suspended. Please contact platform support.'
            });
        }

        const isDemoAccount = Boolean(shop.is_demo || user.is_demo);
        if (isDemoAccount) {
            await provisionDemoCatalog(shop.id, { country: shop.country });
            await shop.reload();
        }

        // Generate Token
        const token = generateToken({ id: user.id, shop_id: shop.id, role: user.role });

        console.log(`[Login] Successful for ${username}. Shop Plan: ${shop.plan}, Active: ${shop.active}`);

        const responseData = {
            message: 'Login successful',
            token,
            user: {
                id: user.id,
                username: user.username,
                role: user.role,
                shop_id: shop.id,
                is_demo: isDemoAccount
            },
            shop: formatShopResponse(shop),
            demo_usage: getDemoUsageSummary(shop)
        };

        res.json(responseData);
    } catch (error) {
        console.error('Login Error:', error);
        res.status(500).json({ error: 'Login failed' });
    }
};

const demoLogin = async (req, res) => {
    try {
        const result = await sequelize.transaction(async (t) => {
            let user = await User.findOne({
                where: { [Op.or]: [{ is_demo: true }, { username: DEMO_DEFAULT_USERNAME }] },
                transaction: t
            });

            let shop = user ? await Shop.findByPk(user.shop_id, { lock: t.LOCK.UPDATE, transaction: t }) : null;
            if (!shop) {
                shop = await Shop.findOne({
                    where: { is_demo: true },
                    lock: t.LOCK.UPDATE,
                    transaction: t
                });
            }

            if (!shop) {
                shop = await Shop.create({
                    ...DEMO_SHOP_CONFIG,
                    is_demo: true,
                    demo_invoices_used: 0
                }, { transaction: t });
            } else {
                const existingInvoiceCount = await Invoice.count({ where: { shop_id: shop.id }, transaction: t });
                const syncedUsed = Math.max(Number(shop.demo_invoices_used || 0), existingInvoiceCount);
                if (!shop.is_demo || syncedUsed !== Number(shop.demo_invoices_used || 0)) {
                    await shop.update({
                        is_demo: true,
                        demo_invoices_used: syncedUsed,
                        demo_invoice_limit: shop.demo_invoice_limit || DEMO_SHOP_CONFIG.demo_invoice_limit
                    }, { transaction: t });
                }
            }

            if (!user) {
                const hashedPassword = await hashPassword(DEMO_DEFAULT_PASSWORD);
                user = await User.create({
                    shop_id: shop.id,
                    username: DEMO_DEFAULT_USERNAME,
                    password_hash: hashedPassword,
                    role: 'admin',
                    is_demo: true
                }, { transaction: t });
            } else if (!user.is_demo) {
                await user.update({ is_demo: true }, { transaction: t });
            }

            if (shop.active === false || shop.active === 0 || shop.active === 'false') {
                return { suspended: true };
            }

            await provisionDemoCatalog(shop.id, { country: shop.country, transaction: t });
            await shop.reload({ transaction: t });

            return { user, shop, suspended: false };
        });

        if (result.suspended) {
            return res.status(403).json({
                error: 'Account Suspended',
                message: 'Your demo shop access has been suspended.'
            });
        }

        const { user, shop } = result;
        const token = generateToken({ id: user.id, shop_id: shop.id, role: user.role });

        res.json({
            message: 'Demo login successful',
            token,
            user: {
                id: user.id,
                username: user.username,
                role: user.role,
                shop_id: shop.id,
                is_demo: true
            },
            shop: formatShopResponse(shop),
            demo_usage: getDemoUsageSummary(shop)
        });
    } catch (error) {
        console.error('Demo Login Error:', error);
        res.status(500).json({ error: 'Demo login failed' });
    }
};

const createStaff = async (req, res) => {
    try {
        const { username, password } = req.body;
        const shop_id = req.user.shop_id;
        const { getPlanLimits } = require('../middleware/planMiddleware');
        const shop = await Shop.findByPk(shop_id);
        const { maxStaff } = getPlanLimits(shop.plan);

        // Enforce staff limit
        const currentStaffCount = await User.count({ where: { shop_id, role: 'staff' } });
        if (currentStaffCount >= maxStaff) {
            return res.status(403).json({
                error: 'Staff limit reached',
                message: `${shop.plan.charAt(0).toUpperCase() + shop.plan.slice(1)} plan allows only ${maxStaff} staff members. Upgrade to add more.`
            });
        }

        // Check if username exists globally
        const existingUser = await User.findOne({ where: { username } });
        if (existingUser) {
            return res.status(400).json({ error: 'Username already exists' });
        }

        const hashedPassword = await hashPassword(password);

        const user = await User.create({
            shop_id,
            username,
            password_hash: hashedPassword,
            role: 'staff'
        });

        res.status(201).json({
            message: 'Staff created successfully',
            user: {
                id: user.id,
                username: user.username,
                role: user.role
            }
        });

    } catch (error) {
        console.error('Create Staff Error:', error);
        res.status(500).json({ error: 'Failed to create staff' });
    }
};

const getStaff = async (req, res) => {
    try {
        const shop_id = req.user.shop_id;
        const staff = await User.findAll({
            where: { shop_id, role: 'staff' },
            attributes: ['id', 'username', 'role', 'created_at']
        });
        res.json(staff);
    } catch (error) {
        console.error('Get Staff Error:', error);
        res.status(500).json({ error: 'Failed to fetch staff' });
    }
};

const deleteStaff = async (req, res) => {
    try {
        const { id } = req.params;
        const shop_id = req.user.shop_id;

        const user = await User.findOne({ where: { id, shop_id, role: 'staff' } });
        if (!user) {
            return res.status(404).json({ error: 'Staff member not found' });
        }

        await user.destroy();
        res.json({ message: 'Staff member deleted successfully' });
    } catch (error) {
        console.error('Delete Staff Error:', error);
        res.status(500).json({ error: 'Failed to delete staff' });
    }
};

const getProfile = async (req, res) => {
    try {
        const user_id = req.user.id;
        const shop_id = req.user.shop_id;

        const user = await User.findByPk(user_id, {
            attributes: ['id', 'username', 'role', 'is_demo']
        });
        const shop = await Shop.findByPk(shop_id);

        if (!user || !shop) {
            return res.status(404).json({ error: 'User or Shop not found' });
        }

        const isDemo = Boolean(shop.is_demo || user.is_demo);
        res.json({
            user: {
                id: user.id,
                username: user.username,
                role: user.role,
                is_demo: isDemo
            },
            shop: formatShopResponse(shop),
            demo_usage: getDemoUsageSummary(shop)
        });
    } catch (error) {
        console.error('Get Profile Error:', error);
        res.status(500).json({ error: 'Failed to fetch profile' });
    }
};

const updateProfile = async (req, res) => {
    try {
        const {
            username,
            password,
            shop_name,
            address,
            state,
            phone,
            email,
            country,
            currency,
            vat_enabled,
            gst_enabled,
            default_tax_pricing_mode,
            round_off_mode,
            trn,
            gstin,
            cr_number,
            bank_name,
            bank_account_number,
            bank_iban_ifsc,
            upi_id,
            invoice_declaration,
            invoice_notes,
            brand_logo,
            brand_color
        } = req.body;
        const user_id = req.user.id;
        const shop_id = req.user.shop_id;
        const user_role = req.user.role;

        // Staff Restrictions: Only admins can update profiles
        if (user_role === 'staff') {
            return res.status(403).json({
                error: 'Forbidden',
                message: 'Staff members are not permitted to modify account settings. Please contact your administrator.'
            });
        }

        const user = await User.findByPk(user_id);
        const shop = await Shop.findByPk(shop_id);

        if (!user || !shop) {
            return res.status(404).json({ error: 'User or Shop not found' });
        }

        if (shop.is_demo || user.is_demo) {
            const rejectedFields = DEMO_PROTECTED_PROFILE_FIELDS.filter((field) => {
                if (field === 'password') {
                    return req.body.password !== undefined && String(req.body.password) !== '';
                }
                return req.body[field] !== undefined;
            });
            if (req.file) {
                rejectedFields.push('brand_logo');
            }
            if (rejectedFields.length > 0) {
                return res.status(403).json({
                    error: `Demo users cannot modify protected shop identity or contact fields: ${rejectedFields.join(', ')}`,
                    code: 'DEMO_PROTECTED_IDENTITY',
                    protected_fields: rejectedFields,
                    is_demo: true
                });
            }

            const updatedShop = await sequelize.transaction(async (t) => {
                const lockedShop = await Shop.findByPk(shop_id, { lock: t.LOCK.UPDATE, transaction: t });
                return applyDemoRegionSettings(lockedShop, req.body, t);
            });

            return res.json({
                message: 'Country & regional compliance settings updated successfully',
                user: {
                    id: user.id,
                    username: user.username,
                    role: user.role,
                    is_demo: true
                },
                shop: formatShopResponse(updatedShop),
                demo_usage: getDemoUsageSummary(updatedShop)
            });
        }

        // Update User details
        if (username) user.username = username;
        if (password) {
            user.password_hash = await hashPassword(password);
        }
        await user.save();

        // Update Shop details
        if (shop_name) shop.name = shop_name;
        if (address !== undefined) shop.address = address;
        if (state !== undefined) shop.state = state ? String(state).trim() : null;
        if (phone !== undefined) shop.phone = phone;
        if (email !== undefined) shop.email = email;
        if (country) shop.country = country;
        if (currency) shop.currency = currency;
        if (vat_enabled !== undefined) shop.vat_enabled = toBooleanFlag(vat_enabled);
        if (gst_enabled !== undefined) shop.gst_enabled = toBooleanFlag(gst_enabled);
        if (default_tax_pricing_mode !== undefined) {
            shop.default_tax_pricing_mode = ['inclusive', 'exclusive'].includes(default_tax_pricing_mode)
                ? default_tax_pricing_mode
                : null;
        }
        if (round_off_mode !== undefined && ['nearest', 'none'].includes(round_off_mode)) {
            shop.round_off_mode = round_off_mode;
        } else if (country === 'IN' && !shop.round_off_mode) {
            shop.round_off_mode = 'nearest';
        }
        if (trn !== undefined) shop.trn = trn;
        if (gstin !== undefined) shop.gstin = gstin;
        if (cr_number !== undefined) shop.cr_number = cr_number;
        if (bank_name !== undefined) shop.bank_name = bank_name;
        if (bank_account_number !== undefined) shop.bank_account_number = bank_account_number;
        if (bank_iban_ifsc !== undefined) shop.bank_iban_ifsc = bank_iban_ifsc;
        if (upi_id !== undefined) shop.upi_id = upi_id;
        if (invoice_declaration !== undefined) shop.invoice_declaration = invoice_declaration;
        if (invoice_notes !== undefined) shop.invoice_notes = invoice_notes;

        // Handle file upload for logo
        if (req.file) {
            shop.brand_logo = uploadMiddleware.processImageToDataUri(req.file, 'logo');
        } else if (brand_logo !== undefined) {
            shop.brand_logo = brand_logo;
        }

        if (brand_color !== undefined) shop.brand_color = brand_color;
        await shop.save();

        res.json({
            message: 'Profile updated successfully',
            user: {
                id: user.id,
                username: user.username,
                role: user.role
            },
            shop: formatShopResponse(shop)
        });
    } catch (error) {
        console.error('Update Profile Error:', error);
        res.status(500).json({ error: 'Failed to update profile' });
    }
};

module.exports = {
    register,
    login,
    demoLogin,
    createStaff,
    getStaff,
    deleteStaff,
    getProfile,
    updateProfile,
    registerSchema,
    loginSchema,
    createStaffSchema,
    updateProfileSchema
};
