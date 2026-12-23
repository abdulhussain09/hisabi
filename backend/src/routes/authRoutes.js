const express = require('express');
const router = express.Router();
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const upload = require('../middleware/upload');
const { rejectIfDemo, DEMO_PROTECTED_PROFILE_FIELDS } = require('../middleware/demoGuard');
const {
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
} = require('../controllers/authController');

const { authLimiter } = require('../middleware/rateLimiter');

const rejectProtectedDemoProfileBeforeSchema = async (req, res, next) => {
    try {
        const { resolveAuthShop } = require('../middleware/demoGuard');
        const { isDemo } = await resolveAuthShop(req);
        if (!isDemo) return next();

        const rejected = DEMO_PROTECTED_PROFILE_FIELDS.filter((field) => {
            if (field === 'password') {
                return req.body?.password !== undefined && String(req.body.password) !== '';
            }
            return req.body?.[field] !== undefined;
        });
        if (req.file) rejected.push('brand_logo');

        if (rejected.length > 0) {
            return res.status(403).json({
                error: `Demo users cannot modify protected shop identity or contact fields: ${rejected.join(', ')}`,
                code: 'DEMO_PROTECTED_IDENTITY',
                protected_fields: rejected,
                is_demo: true
            });
        }
        return next();
    } catch (err) {
        return res.status(500).json({ error: 'Failed to validate demo profile request' });
    }
};

router.post('/register', authLimiter, validate(registerSchema), register);
router.post('/login', authLimiter, validate(loginSchema), login);
router.post('/demo-login', authLimiter, demoLogin);
router.post('/staff', authenticate, authorize(['admin']), rejectIfDemo('DEMO_STAFF_FORBIDDEN', 'Demo accounts cannot add staff members.'), validate(createStaffSchema), createStaff);
router.get('/staff', authenticate, authorize(['admin']), getStaff);
router.delete('/staff/:id', authenticate, authorize(['admin']), rejectIfDemo('DEMO_STAFF_FORBIDDEN', 'Demo accounts cannot delete staff members.'), deleteStaff);
router.get('/profile', authenticate, getProfile);
router.put('/profile', authenticate, upload.single('brand_logo'), rejectProtectedDemoProfileBeforeSchema, validate(updateProfileSchema), updateProfile);

module.exports = router;
