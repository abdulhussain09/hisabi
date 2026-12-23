const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const { rejectIfDemo } = require('../middleware/demoGuard');
const { getAdjustments, createAdjustment, getLowStock } = require('../controllers/stockAdjustmentController');

router.use(authenticate);
router.get('/low-stock', getLowStock);
router.get('/', getAdjustments);
router.post('/', authorize(['admin']), rejectIfDemo('DEMO_STOCK_ADJUST_FORBIDDEN', 'Demo accounts cannot manually modify inventory stock quantities.'), createAdjustment);

module.exports = router;
