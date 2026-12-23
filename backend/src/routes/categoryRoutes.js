const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const { rejectIfDemo } = require('../middleware/demoGuard');
const { createCategory, getCategories, updateCategory, deleteCategory } = require('../controllers/categoryController');

router.use(authenticate);

const blockDemoCategory = rejectIfDemo('DEMO_CATEGORY_FORBIDDEN', 'Demo accounts cannot create, rename, or delete categories.');

router.post('/', authorize(['admin']), blockDemoCategory, createCategory);
router.get('/', getCategories);
router.put('/:id', authorize(['admin']), blockDemoCategory, updateCategory);
router.delete('/:id', authorize(['admin']), blockDemoCategory, deleteCategory);

module.exports = router;
