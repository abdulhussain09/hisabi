const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const { getDashboardStats, getFullDashboardStats, getDailySales, getProfitAnalysis, getTrendData, getAdvancedAnalytics, getTaxSummary } = require('../controllers/reportController');
const { requirePlan } = require('../middleware/planMiddleware');
const { getEndOfDay } = require('../controllers/endOfDayController');

const { requireAdmin } = require('../middleware/auth');

router.use(authenticate);

router.get('/stats', getDashboardStats);
router.get('/fullstats', requirePlan('gold', { allowDemo: true }), getFullDashboardStats);
router.get('/daily', requireAdmin, requirePlan('gold', { allowDemo: true }), getDailySales);
router.get('/profit', requireAdmin, requirePlan('gold', { allowDemo: true }), getProfitAnalysis);
router.get('/trend', requireAdmin, requirePlan('gold', { allowDemo: true }), getTrendData);
router.get('/advanced', requireAdmin, requirePlan('gold', { allowDemo: true }), getAdvancedAnalytics);
router.get('/tax-summary', requireAdmin, requirePlan('gold', { allowDemo: true }), getTaxSummary);
router.get('/end-of-day', requireAdmin, requirePlan('gold', { allowDemo: true }), getEndOfDay);

module.exports = router;

