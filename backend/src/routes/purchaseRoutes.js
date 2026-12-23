const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const { rejectIfDemo } = require('../middleware/demoGuard');
const { listPurchases, createPurchase } = require('../controllers/purchaseController');
const { requirePlan } = require('../middleware/planMiddleware');

router.use(authenticate);
router.use(requirePlan('gold'));
router.get('/', listPurchases);
router.post('/', authorize(['admin']), rejectIfDemo('DEMO_PURCHASE_FORBIDDEN', 'Demo accounts cannot record purchase orders or modify inventory stock.'), createPurchase);

module.exports = router;
