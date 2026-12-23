const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const { rejectIfDemo } = require('../middleware/demoGuard');
const { createOrder, verifyPayment, handleWebhook } = require('../controllers/razorpayController');

const { paymentLimiter } = require('../middleware/rateLimiter');

const blockDemoPayment = rejectIfDemo(
    'DEMO_PAYMENT_FORBIDDEN',
    'Demo accounts cannot purchase paid subscriptions. Please create your own store account to upgrade.'
);

// Authenticated endpoints
router.post('/create-order', authenticate, blockDemoPayment, paymentLimiter, createOrder);
router.post('/verify', authenticate, blockDemoPayment, paymentLimiter, verifyPayment);

router.post('/webhook', paymentLimiter, handleWebhook);

module.exports = router;
