const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../middleware/auth');
const {
    listCreditNotes,
    getCreditNote,
    createCreditNote,
    deleteCreditNote,
    downloadCreditNotePDF
} = require('../controllers/returnController');

router.use(authenticate);
router.get('/', listCreditNotes);
router.get('/:id', getCreditNote);
router.post('/', authorize(['admin']), createCreditNote);
router.delete('/:id', authorize(['admin']), deleteCreditNote);
router.get('/:id/pdf', downloadCreditNotePDF);

module.exports = router;
