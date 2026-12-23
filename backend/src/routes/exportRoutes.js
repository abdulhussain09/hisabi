const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const { requirePlan } = require('../middleware/planMiddleware');
const { rejectIfDemo } = require('../middleware/demoGuard');
const { exportSalesCSV, exportSalesPDF, exportTaxSummaryCSV } = require('../controllers/exportController');

const blockDemoExport = rejectIfDemo(
    'DEMO_EXPORT_FORBIDDEN',
    'Report CSV and PDF exports are not available on the Demo Account. Register a paid account to export reports.'
);

router.get('/sales-csv', authenticate, blockDemoExport, requirePlan('gold'), exportSalesCSV);
router.get('/sales-pdf', authenticate, blockDemoExport, requirePlan('gold'), exportSalesPDF);
router.get('/tax-summary-csv', authenticate, blockDemoExport, requirePlan('gold'), exportTaxSummaryCSV);

module.exports = router;
