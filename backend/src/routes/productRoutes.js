const express = require('express');
const router = express.Router();
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { rejectIfDemo, validateProductUpdateWithDemoGuard } = require('../middleware/demoGuard');
const {
    listProducts,
    getProduct,
    createProduct,
    updateProduct,
    deleteProduct,
    productSchema
} = require('../controllers/productController');

const upload = require('../middleware/upload');

// All product routes require authentication
router.use(authenticate);

// Staff and Admin can view products
router.get('/', listProducts);
router.get('/:id', getProduct);

// Only Admin can manage products (Demo restricted to selling_price edit only)
router.post(
    '/',
    authorize(['admin']),
    rejectIfDemo('DEMO_PRODUCT_CREATE_FORBIDDEN', 'Demo accounts cannot add or import products. You may edit selling prices of the 7 demo products.'),
    upload.single('image'),
    validate(productSchema),
    createProduct
);
router.put(
    '/:id',
    authorize(['admin']),
    upload.single('image'),
    validateProductUpdateWithDemoGuard(productSchema),
    updateProduct
);
router.delete(
    '/:id',
    authorize(['admin']),
    rejectIfDemo('DEMO_PRODUCT_DELETE_FORBIDDEN', 'Demo accounts cannot delete predefined demo products.'),
    deleteProduct
);

module.exports = router;
