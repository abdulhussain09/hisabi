const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const { rejectIfDemo } = require('../middleware/demoGuard');
const { listReturns, createReturn, deleteReturn } = require('../controllers/returnController');

router.use(authenticate);
router.get('/', listReturns);
router.post('/', authorize(['admin']), rejectIfDemo('DEMO_MANUAL_RETURN_FORBIDDEN', 'Manual unlinked returns are disabled on Demo accounts. Use invoice-linked Credit Notes instead.'), createReturn);
router.delete('/:id', authorize(['admin']), deleteReturn);

module.exports = router;
