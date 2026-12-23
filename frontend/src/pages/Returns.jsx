import { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { formatCurrency } from '../utils/currencyUtils';
import {
    parseInvoiceListResponse,
    isEligibleReturnInvoice,
    matchesInvoiceSearchQuery,
    computeInvoiceReturnSummary
} from '../utils/returnUtils';
import {
    RotateCcw, Plus, X, Loader2, Package, Info, FileText, Download, Search, AlertCircle, Trash2
} from 'lucide-react';

const today = () => new Date().toISOString().split('T')[0];
const EMPTY_LEGACY = { product_id: '', quantity: 1, reason: '', refund_amount: '', invoice_ref: '', return_date: today() };

const Returns = () => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const isAdmin = user?.role === 'admin';
    const currency = user?.shop?.currency || 'INR';
    const country = (user?.shop?.country || 'AE').toUpperCase();
    const decimals = currency === 'KWD' ? 3 : 2;

    const [activeTab, setActiveTab] = useState('credit_notes'); // 'credit_notes' | 'legacy'
    const [creditNotes, setCreditNotes] = useState([]);
    const [returns, setReturns] = useState([]);
    const [products, setProducts] = useState([]);
    const [loading, setLoading] = useState(true);

    // Invoice-Linked Credit Note Modal State
    const [showCNModal, setShowCNModal] = useState(false);
    const [invoices, setInvoices] = useState([]);
    const [invoiceSearch, setInvoiceSearch] = useState('');
    const [searchingInvoices, setSearchingInvoices] = useState(false);
    const [selectedInvoice, setSelectedInvoice] = useState(null);
    const [selectedReturnSummary, setSelectedReturnSummary] = useState(null);
    const [loadingInvoice, setLoadingInvoice] = useState(false);
    const [priorReturnedQty, setPriorReturnedQty] = useState({});
    const [returnQtys, setReturnQtys] = useState({});
    const [cnReason, setCnReason] = useState('');
    const [refundMethod, setRefundMethod] = useState('cash');
    const [returnDate, setReturnDate] = useState(today());
    const [cnError, setCnError] = useState('');
    const [submittingCN, setSubmittingCN] = useState(false);
    const [downloadingId, setDownloadingId] = useState(null);
    const [deletingId, setDeletingId] = useState(null);
    const searchSeqRef = useRef(0);

    // Legacy Modal State
    const [showLegacyModal, setShowLegacyModal] = useState(false);
    const [legacyForm, setLegacyForm] = useState(EMPTY_LEGACY);
    const [savingLegacy, setSavingLegacy] = useState(false);

    const fetchAll = async () => {
        setLoading(true);
        try {
            const [cnRes, retRes, prodRes] = await Promise.allSettled([
                api.get('/credit-notes'),
                api.get('/returns'),
                api.get('/products')
            ]);
            if (cnRes.status === 'fulfilled') setCreditNotes(Array.isArray(cnRes.value.data) ? cnRes.value.data : []);
            if (retRes.status === 'fulfilled') setReturns(Array.isArray(retRes.value.data) ? retRes.value.data : []);
            if (prodRes.status === 'fulfilled') setProducts(Array.isArray(prodRes.value.data) ? prodRes.value.data : []);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchAll();
    }, []);

    const openCreditNoteModal = () => {
        setShowCNModal(true);
        setInvoiceSearch('');
        setInvoices([]);
        setSelectedInvoice(null);
        setSelectedReturnSummary(null);
        setReturnQtys({});
        setPriorReturnedQty({});
        setCnReason('');
        setRefundMethod('cash');
        setReturnDate(today());
        setCnError('');
    };

    useEffect(() => {
        if (!showCNModal || selectedInvoice) return undefined;

        const trimmed = invoiceSearch.trim();
        const delayMs = trimmed ? 250 : 0;
        const seq = ++searchSeqRef.current;
        const controller = new AbortController();

        const timer = setTimeout(async () => {
            setSearchingInvoices(true);
            setCnError('');
            try {
                const params = { page: 1, limit: 25, eligible_for_return: true };
                if (trimmed) params.search = trimmed;
                const res = await api.get('/invoices', { params, signal: controller.signal });
                if (seq !== searchSeqRef.current) return;
                const { rows } = parseInvoiceListResponse(res.data);
                setInvoices(rows.filter(isEligibleReturnInvoice));
            } catch (err) {
                if (controller.signal.aborted || err?.code === 'ERR_CANCELED') return;
                if (seq !== searchSeqRef.current) return;
                setInvoices([]);
                setCnError(err.response?.data?.error || 'Failed to load eligible invoices');
            } finally {
                if (seq === searchSeqRef.current) {
                    setSearchingInvoices(false);
                }
            }
        }, delayMs);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [showCNModal, selectedInvoice, invoiceSearch]);

    const handleSelectInvoice = async (invSummary) => {
        setLoadingInvoice(true);
        setCnError('');
        try {
            const [invRes, priorRes] = await Promise.all([
                api.get(`/invoices/${invSummary.id}`),
                api.get(`/credit-notes?invoice_id=${invSummary.id}`)
            ]);
            const fullInv = invRes.data;
            if (fullInv && !fullInv.customer_name && invSummary.customer_name) {
                fullInv.customer_name = invSummary.customer_name;
            }
            if (fullInv && !fullInv.customer_phone && invSummary.customer_phone) {
                fullInv.customer_phone = invSummary.customer_phone;
            }
            const priorCNs = Array.isArray(priorRes.data) ? priorRes.data : [];
            const summary = computeInvoiceReturnSummary(fullInv, priorCNs, decimals);
            const qtyMap = {};
            for (const [itemId, itemStatus] of Object.entries(summary.items_by_id || {})) {
                qtyMap[itemId] = itemStatus.returned_qty || 0;
            }
            setPriorReturnedQty(qtyMap);
            setSelectedReturnSummary(summary);
            setReturnQtys({});
            setSelectedInvoice(fullInv);
        } catch (err) {
            setCnError(err.response?.data?.error || 'Failed to load invoice items');
        } finally {
            setLoadingInvoice(false);
        }
    };

    const filteredInvoices = useMemo(() => {
        return invoices.filter((inv) => matchesInvoiceSearchQuery(inv, invoiceSearch)).slice(0, 25);
    }, [invoices, invoiceSearch]);

    const previewReversal = useMemo(() => {
        if (!selectedInvoice) return { taxable: 0, tax: 0, total: 0 };
        let taxable = 0;
        let tax = 0;
        let total = 0;
        for (const item of selectedInvoice.items || []) {
            const rq = parseInt(returnQtys[item.id] || 0, 10);
            const origQty = Number(item.quantity || 1);
            if (rq > 0 && origQty > 0) {
                const ratio = rq / origQty;
                taxable += parseFloat(item.taxable_amount || 0) * ratio;
                tax += parseFloat(item.tax_amount || 0) * ratio;
                total += parseFloat(item.line_total || 0) * ratio;
            }
        }
        const maxRefund = selectedReturnSummary?.remaining_refundable_amount;
        if (typeof maxRefund === 'number' && total > maxRefund) {
            total = maxRefund;
        }
        return { taxable, tax, total };
    }, [selectedInvoice, returnQtys, selectedReturnSummary]);

    const handleSubmitCreditNote = async (e) => {
        e.preventDefault();
        if (!selectedInvoice) return;
        const itemsToReturn = Object.entries(returnQtys)
            .map(([invoice_item_id, quantity]) => ({ invoice_item_id, quantity: parseInt(quantity, 10) || 0 }))
            .filter((x) => x.quantity > 0);

        if (itemsToReturn.length === 0) {
            setCnError('Enter at least 1 quantity to return');
            return;
        }

        setSubmittingCN(true);
        setCnError('');
        try {
            const idempotency_key = typeof crypto !== 'undefined' && crypto.randomUUID
                ? crypto.randomUUID()
                : `cn_${Date.now()}`;
            await api.post('/credit-notes', {
                invoice_id: selectedInvoice.id,
                idempotency_key,
                reason: cnReason,
                return_date: returnDate,
                refund_method: refundMethod,
                items: itemsToReturn
            });
            setShowCNModal(false);
            fetchAll();
        } catch (err) {
            setCnError(err.response?.data?.error || 'Failed to issue credit note');
        } finally {
            setSubmittingCN(false);
        }
    };

    const handleDownloadCNPdf = async (cn) => {
        setDownloadingId(cn.id);
        try {
            const res = await api.get(`/credit-notes/${cn.id}/pdf`, { responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([res.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `${cn.credit_note_number}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch (err) {
            alert(err.response?.data?.error || 'Failed to download Credit Note PDF');
        } finally {
            setDownloadingId(null);
        }
    };

    const handleSubmitLegacy = async (e) => {
        e.preventDefault();
        setSavingLegacy(true);
        try {
            await api.post('/returns', legacyForm);
            setShowLegacyModal(false);
            setLegacyForm(EMPTY_LEGACY);
            fetchAll();
        } catch (err) {
            alert(err.response?.data?.error || 'Failed');
        } finally {
            setSavingLegacy(false);
        }
    };

    const handleDeleteCreditNote = async (cn) => {
        if (!isAdmin) return;
        if (!window.confirm(`Delete Credit Note ${cn.credit_note_number}? Stock and invoice due adjustments from this return will be reversed.`)) {
            return;
        }
        setDeletingId(cn.id);
        try {
            await api.delete(`/credit-notes/${cn.id}`);
            fetchAll();
        } catch (err) {
            alert(err.response?.data?.error || 'Failed to delete credit note');
        } finally {
            setDeletingId(null);
        }
    };

    const handleDeleteLegacyReturn = async (ret) => {
        if (!isAdmin) return;
        if (!window.confirm('Delete this legacy return record? Restored product stock will be reversed.')) {
            return;
        }
        setDeletingId(ret.id);
        try {
            await api.delete(`/returns/${ret.id}`);
            fetchAll();
        } catch (err) {
            alert(err.response?.data?.error || 'Failed to delete return');
        } finally {
            setDeletingId(null);
        }
    };

    return (
        <div className="space-y-6 animate-fade-in">
            {/* Header */}
            <div className="page-header">
                <div className="page-title-group">
                    <div className="page-icon bg-rose-500">
                        <RotateCcw className="w-5 h-5" />
                    </div>
                    <div>
                        <h1 className="page-title">{t('returns.title')}</h1>
                        <p className="page-subtitle">{t('returns.subtitle')}</p>
                    </div>
                </div>

                {isAdmin && (
                    <div className="flex items-center gap-2">
                        {activeTab === 'legacy' && (
                            <button
                                onClick={() => { setLegacyForm(EMPTY_LEGACY); setShowLegacyModal(true); }}
                                className="btn-ghost flex-shrink-0"
                            >
                                <Plus className="w-4 h-4" /> Manual Return
                            </button>
                        )}
                        <button onClick={openCreditNoteModal} className="btn-primary flex-shrink-0">
                            <Plus className="w-4 h-4" /> {t('returns.new_credit_note')}
                        </button>
                    </div>
                )}
            </div>

            {/* Info Banner */}
            <div className="flex items-start gap-3 px-4 py-3 bg-blue-50 border border-blue-100 rounded-xl text-sm text-blue-800">
                <Info className="w-4 h-4 mt-0.5 flex-shrink-0 text-blue-600" />
                <span className="font-medium">
                    Invoice-linked Credit Notes proportionally reverse CGST/SGST/IGST/VAT from original snapshots, restore inventory stock, and adjust tax reports automatically.
                </span>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
                <button
                    type="button"
                    onClick={() => setActiveTab('credit_notes')}
                    className={`px-4 py-2 rounded-xl text-xs font-black transition-all ${activeTab === 'credit_notes' ? 'bg-[#024282] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >
                    {t('returns.credit_notes')} ({creditNotes.length})
                </button>
                <button
                    type="button"
                    onClick={() => setActiveTab('legacy')}
                    className={`px-4 py-2 rounded-xl text-xs font-black transition-all ${activeTab === 'legacy' ? 'bg-[#024282] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >
                    {t('returns.legacy_returns')} ({returns.length})
                </button>
            </div>

            {/* Credit Notes Table */}
            {activeTab === 'credit_notes' && (
                <div className="card overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>Credit Note #</th>
                                    <th>Ref Invoice #</th>
                                    <th>Customer</th>
                                    <th>Date</th>
                                    <th className="text-right">Taxable</th>
                                    <th className="text-right">{country === 'IN' ? 'GST Reversed' : 'Tax Reversed'}</th>
                                    <th>Method</th>
                                    <th className="text-right">Total Refund</th>
                                    <th className="text-right">{isAdmin ? t('common.actions') : 'PDF'}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    Array(4).fill(0).map((_, i) => (
                                        <tr key={i}><td colSpan={9}><div className="skeleton h-3 w-full rounded" /></td></tr>
                                    ))
                                ) : creditNotes.length === 0 ? (
                                    <tr>
                                        <td colSpan={9}>
                                            <div className="empty-state">
                                                <div className="empty-icon"><FileText className="w-5 h-5" /></div>
                                                <p className="empty-title">No credit notes issued yet</p>
                                                <p className="empty-sub">Use &ldquo;Issue Credit Note&rdquo; above to return items against an existing invoice.</p>
                                            </div>
                                        </td>
                                    </tr>
                                ) : (
                                    creditNotes.map((cn) => (
                                        <tr key={cn.id}>
                                            <td className="font-mono font-black text-[#024282]">{cn.credit_note_number}</td>
                                            <td className="font-mono font-bold text-slate-700">
                                                #{String(cn.invoice?.invoice_number || '—').padStart(4, '0')}
                                            </td>
                                            <td className="font-semibold text-slate-900">
                                                {cn.invoice?.customer_name || 'Walk-in Customer'}
                                            </td>
                                            <td className="text-slate-500">
                                                {new Date(cn.return_date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                                            </td>
                                            <td className="text-right font-semibold tabular-nums">
                                                {formatCurrency(cn.taxable_total, currency, true)}
                                            </td>
                                            <td className="text-right font-semibold text-rose-700 tabular-nums">
                                                {formatCurrency(cn.tax_total, currency, true)}
                                            </td>
                                            <td>
                                                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold uppercase">
                                                    {cn.refund_method === 'due_adjustment' ? 'Due Adjusted' : cn.refund_method}
                                                </span>
                                            </td>
                                            <td className="text-right font-black text-slate-900 tabular-nums">
                                                {formatCurrency(cn.total_refund, currency, true)}
                                            </td>
                                            <td className="text-right">
                                                <div className="inline-flex items-center justify-end gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDownloadCNPdf(cn)}
                                                        disabled={downloadingId === cn.id}
                                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 text-[#024282] hover:bg-blue-100 text-xs font-bold disabled:opacity-50"
                                                    >
                                                        {downloadingId === cn.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                                                        <span>PDF</span>
                                                    </button>
                                                    {isAdmin && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteCreditNote(cn)}
                                                            disabled={deletingId === cn.id}
                                                            className="btn p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg disabled:opacity-50"
                                                            title="Delete Credit Note"
                                                        >
                                                            {deletingId === cn.id ? <Loader2 className="w-3.5 h-3.5 animate-spin text-red-500" /> : <Trash2 className="w-3.5 h-3.5" />}
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Legacy Returns Table (Preserved for Historical Audit) */}
            {activeTab === 'legacy' && (
                <div className="card overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>Product</th>
                                    <th>Qty</th>
                                    <th>Reason</th>
                                    <th>Invoice Ref</th>
                                    <th>Date</th>
                                    <th className="text-right">Refund</th>
                                    {isAdmin && <th className="text-right">{t('common.actions')}</th>}
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    Array(4).fill(0).map((_, i) => (
                                        <tr key={i}><td colSpan={isAdmin ? 7 : 6}><div className="skeleton h-3 w-full rounded" /></td></tr>
                                    ))
                                ) : returns.length === 0 ? (
                                    <tr>
                                        <td colSpan={isAdmin ? 7 : 6}>
                                            <div className="empty-state">
                                                <div className="empty-icon"><RotateCcw className="w-5 h-5" /></div>
                                                <p className="empty-title">No legacy returns recorded</p>
                                            </div>
                                        </td>
                                    </tr>
                                ) : (
                                    returns.map((r) => (
                                        <tr key={r.id}>
                                            <td>
                                                <div className="flex items-center gap-2">
                                                    <div className="w-7 h-7 bg-rose-50 rounded-lg flex items-center justify-center flex-shrink-0">
                                                        <Package className="w-3.5 h-3.5 text-rose-500" />
                                                    </div>
                                                    <span className="font-medium text-gray-900">{r.product?.name || `Product #${r.product_id}`}</span>
                                                </div>
                                            </td>
                                            <td><span className="badge-red">{r.quantity} units</span></td>
                                            <td className="text-gray-500 max-w-[160px] truncate">{r.reason || '—'}</td>
                                            <td className="text-gray-500">{r.invoice_ref || '—'}</td>
                                            <td className="text-gray-500">
                                                {new Date(r.return_date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                                            </td>
                                            <td className="text-right font-black text-gray-900">
                                                {parseFloat(r.refund_amount || 0).toLocaleString(undefined, { minimumFractionDigits: decimals })}
                                            </td>
                                            {isAdmin && (
                                                <td className="text-right">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteLegacyReturn(r)}
                                                        disabled={deletingId === r.id}
                                                        className="btn p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg disabled:opacity-50"
                                                        title="Delete Return"
                                                    >
                                                        {deletingId === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin text-red-500" /> : <Trash2 className="w-3.5 h-3.5" />}
                                                    </button>
                                                </td>
                                            )}
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Issue Credit Note Modal */}
            {showCNModal && (
                <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && setShowCNModal(false)}>
                    <div className="modal-box max-w-2xl max-h-[90vh] flex flex-col">
                        <div className="modal-header">
                            <h2 className="modal-title flex items-center gap-2">
                                <RotateCcw className="w-4 h-4 text-[#024282]" />
                                {t('returns.new_credit_note')}
                            </h2>
                            <button onClick={() => setShowCNModal(false)} className="btn-icon"><X className="w-4 h-4" /></button>
                        </div>

                        <form onSubmit={handleSubmitCreditNote} className="flex-1 overflow-y-auto flex flex-col">
                            <div className="modal-body space-y-4">
                                {cnError && (
                                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-bold text-red-700 flex items-center gap-2">
                                        <AlertCircle className="w-4 h-4 flex-shrink-0" />
                                        <span>{cnError}</span>
                                    </div>
                                )}

                                {!selectedInvoice ? (
                                    <div className="space-y-3">
                                        <div className="relative">
                                            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                                            <input
                                                type="text"
                                                autoFocus
                                                value={invoiceSearch}
                                                onChange={(e) => setInvoiceSearch(e.target.value)}
                                                placeholder={t('returns.search_invoice')}
                                                className="w-full ps-9 pe-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:bg-white focus:border-[#024282]"
                                            />
                                        </div>

                                        {searchingInvoices || loadingInvoice ? (
                                            <div className="py-8 text-center space-y-2">
                                                <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#024282]" />
                                                <p className="text-xs text-slate-400">
                                                    {loadingInvoice ? 'Loading invoice items...' : 'Searching invoices...'}
                                                </p>
                                            </div>
                                        ) : (
                                            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-72 overflow-y-auto">
                                                {filteredInvoices.length === 0 ? (
                                                    <p className="py-6 text-center text-xs text-slate-400">
                                                        {cnError ? 'Unable to load invoices' : 'No eligible invoices found'}
                                                    </p>
                                                ) : (
                                                    filteredInvoices.map((inv) => {
                                                        const invSummary = inv.return_summary || computeInvoiceReturnSummary(inv, [], decimals);
                                                        const isFullyReturned = invSummary.is_fully_returned;
                                                        const displayStatus = Number(inv.paid_amount || 0) <= 0 && Number(inv.due_amount || 0) > 0
                                                            ? 'unpaid'
                                                            : inv.status;
                                                        return (
                                                            <button
                                                                key={inv.id}
                                                                type="button"
                                                                disabled={isFullyReturned}
                                                                onClick={() => handleSelectInvoice(inv)}
                                                                className={`w-full px-3.5 py-2.5 text-start flex items-center justify-between gap-3 transition-colors ${
                                                                    isFullyReturned
                                                                        ? 'opacity-60 cursor-not-allowed bg-slate-50/70'
                                                                        : 'hover:bg-blue-50/70'
                                                                }`}
                                                            >
                                                                <div className="min-w-0">
                                                                    <div className="flex items-center flex-wrap gap-1.5">
                                                                        <span className="font-mono font-black text-xs text-[#024282]">
                                                                            #{String(inv.invoice_number).padStart(4, '0')}
                                                                        </span>
                                                                        <span className="text-xs font-bold text-slate-900 truncate">
                                                                            {inv.customer_name || inv.Customer?.name || 'Walk-in Customer'}
                                                                        </span>
                                                                        {(inv.customer_phone || inv.Customer?.phone) && (
                                                                            <span className="text-[11px] font-mono text-slate-500">
                                                                                · {inv.customer_phone || inv.Customer?.phone}
                                                                            </span>
                                                                        )}
                                                                        {isFullyReturned && (
                                                                            <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-black uppercase">
                                                                                Fully Returned
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    <p className="text-[11px] text-slate-400 mt-0.5">
                                                                        {new Date(inv.date || inv.created_at).toLocaleDateString()} · Status: <span className="uppercase font-semibold">{displayStatus}</span>
                                                                        {invSummary.returned_qty > 0 && (
                                                                            <span className="ms-1.5 text-amber-700 font-semibold">
                                                                                · Returned: {invSummary.returned_qty} ({formatCurrency(invSummary.returned_amount, currency, true)})
                                                                            </span>
                                                                        )}
                                                                    </p>
                                                                </div>
                                                                <div className="text-end flex-shrink-0">
                                                                    <p className="text-xs font-black text-slate-900">
                                                                        {formatCurrency(inv.grand_total, currency, true)}
                                                                    </p>
                                                                    <p className="text-[10px] font-bold text-emerald-700">
                                                                        Returnable: {invSummary.remaining_qty} qty · {formatCurrency(invSummary.remaining_refundable_amount, currency, true)}
                                                                    </p>
                                                                    {Number(inv.due_amount || 0) > 0 && (
                                                                        <p className="text-[10px] font-bold text-rose-600">
                                                                            Due: {formatCurrency(inv.due_amount, currency, true)}
                                                                        </p>
                                                                    )}
                                                                </div>
                                                            </button>
                                                        );
                                                    })
                                                )}
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <div className="space-y-4">
                                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2">
                                            <div>
                                                <p className="text-xs font-black text-[#024282]">
                                                    Invoice #{String(selectedInvoice.invoice_number).padStart(4, '0')} — {selectedInvoice.customer_name || 'Walk-in Customer'}
                                                </p>
                                                <p className="text-[11px] text-slate-500">
                                                    Grand Total: {formatCurrency(selectedInvoice.grand_total, currency, true)} · Balance Due: {formatCurrency(selectedInvoice.due_amount, currency, true)}
                                                    {selectedReturnSummary && (
                                                        <span className="ms-1.5 font-semibold text-emerald-700">
                                                            · Remaining Returnable: {selectedReturnSummary.remaining_qty} qty ({formatCurrency(selectedReturnSummary.remaining_refundable_amount, currency, true)})
                                                        </span>
                                                    )}
                                                </p>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSelectedInvoice(null);
                                                    setSelectedReturnSummary(null);
                                                }}
                                                className="text-xs font-bold text-blue-700 hover:underline flex-shrink-0"
                                            >
                                                Change Invoice
                                            </button>
                                        </div>

                                        <div className="border border-slate-200 rounded-xl overflow-hidden">
                                            <table className="w-full text-xs">
                                                <thead className="bg-slate-100 text-slate-600 text-[10px] font-black uppercase">
                                                    <tr>
                                                        <th className="py-2 px-3 text-start">Item</th>
                                                        <th className="py-2 px-2 text-center">Sold</th>
                                                        <th className="py-2 px-2 text-center">Prev Ret</th>
                                                        <th className="py-2 px-2 text-center">Rem Qty</th>
                                                        <th className="py-2 px-2 text-center">Return Qty</th>
                                                        <th className="py-2 px-3 text-end">Line / Rem Value</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-slate-100">
                                                    {(selectedInvoice.items || []).map((item) => {
                                                        const itemSummary = selectedReturnSummary?.items_by_id?.[item.id];
                                                        const prevQty = itemSummary ? itemSummary.returned_qty : (priorReturnedQty[item.id] || 0);
                                                        const remaining = itemSummary
                                                            ? itemSummary.remaining_qty
                                                            : Math.max(0, Number(item.quantity || 0) - prevQty);
                                                        const remValue = itemSummary
                                                            ? itemSummary.remaining_refundable_amount
                                                            : parseFloat(item.line_total || 0);
                                                        return (
                                                            <tr key={item.id}>
                                                                <td className="py-2 px-3">
                                                                    <p className="font-bold text-slate-900">{item.item_name || item.Product?.name || 'Item'}</p>
                                                                    <p className="text-[10px] text-slate-400">
                                                                        Rate: {formatCurrency(item.entered_unit_price ?? item.unit_price ?? 0, currency, true)} · GST/Tax: {formatCurrency(item.tax_amount || 0, currency, true)}
                                                                    </p>
                                                                </td>
                                                                <td className="py-2 px-2 text-center font-bold">{item.quantity}</td>
                                                                <td className="py-2 px-2 text-center text-slate-500">{prevQty}</td>
                                                                <td className="py-2 px-2 text-center font-bold text-emerald-700">{remaining}</td>
                                                                <td className="py-2 px-2 text-center">
                                                                    <input
                                                                        type="number"
                                                                        min="0"
                                                                        max={remaining}
                                                                        disabled={remaining <= 0}
                                                                        value={returnQtys[item.id] ?? 0}
                                                                        onChange={(e) => {
                                                                            const val = Math.min(remaining, Math.max(0, parseInt(e.target.value, 10) || 0));
                                                                            setReturnQtys((p) => ({ ...p, [item.id]: val }));
                                                                        }}
                                                                        className="w-16 px-2 py-1 text-center font-bold bg-slate-50 border border-slate-200 rounded-lg disabled:opacity-40"
                                                                    />
                                                                </td>
                                                                <td className="py-2 px-3 text-end">
                                                                    <p className="font-bold">{formatCurrency(item.line_total || 0, currency, true)}</p>
                                                                    <p className="text-[10px] text-emerald-700 font-semibold">
                                                                        Rem: {formatCurrency(remValue, currency, true)}
                                                                    </p>
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                            <div>
                                                <label className="form-label">{t('returns.refund_mode')}</label>
                                                <select
                                                    className="input-field"
                                                    value={refundMethod}
                                                    onChange={(e) => setRefundMethod(e.target.value)}
                                                >
                                                    <option value="cash">Cash Refund</option>
                                                    <option value="card">Card Refund</option>
                                                    <option value="upi">UPI / Digital Refund</option>
                                                    <option value="bank_transfer">Bank Transfer</option>
                                                    {Number(selectedInvoice.due_amount || 0) > 0 && (
                                                        <option value="due_adjustment">Adjust Invoice Due Balance</option>
                                                    )}
                                                </select>
                                            </div>
                                            <div>
                                                <label className="form-label">Return Date</label>
                                                <input
                                                    type="date"
                                                    className="input-field"
                                                    value={returnDate}
                                                    onChange={(e) => setReturnDate(e.target.value)}
                                                />
                                            </div>
                                            <div>
                                                <label className="form-label">{t('returns.reason')}</label>
                                                <input
                                                    type="text"
                                                    className="input-field"
                                                    placeholder="Damaged / Return reason..."
                                                    value={cnReason}
                                                    onChange={(e) => setCnReason(e.target.value)}
                                                />
                                            </div>
                                        </div>

                                        <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                                            <span className="font-semibold text-slate-700">
                                                Estimated Taxable Reversal: <strong>{formatCurrency(previewReversal.taxable, currency, true)}</strong> · Tax Reversal: <strong>{formatCurrency(previewReversal.tax, currency, true)}</strong>
                                            </span>
                                            <span className="font-black text-sm text-[#024282]">
                                                Est. Credit Total: {formatCurrency(previewReversal.total, currency, true)}
                                            </span>
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div className="modal-footer">
                                <button type="button" onClick={() => setShowCNModal(false)} className="btn-ghost flex-1">
                                    {t('common.cancel')}
                                </button>
                                {selectedInvoice && (
                                    <button type="submit" disabled={submittingCN} className="btn-primary flex-1">
                                        {submittingCN ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                                        <span>{t('returns.issue_btn')}</span>
                                    </button>
                                )}
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Legacy Modal */}
            {showLegacyModal && (
                <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && setShowLegacyModal(false)}>
                    <div className="modal-box max-w-md">
                        <div className="modal-header">
                            <h2 className="modal-title">Manual Return (Legacy)</h2>
                            <button onClick={() => setShowLegacyModal(false)} className="btn-icon"><X className="w-4 h-4" /></button>
                        </div>
                        <form onSubmit={handleSubmitLegacy}>
                            <div className="modal-body">
                                <div>
                                    <label className="form-label">Product *</label>
                                    <select className="input-field" required value={legacyForm.product_id} onChange={(e) => setLegacyForm({ ...legacyForm, product_id: e.target.value })}>
                                        <option value="">Select a product...</option>
                                        {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                                    </select>
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <label className="form-label">Quantity *</label>
                                        <input className="input-field" type="number" min="1" required value={legacyForm.quantity} onChange={(e) => setLegacyForm({ ...legacyForm, quantity: e.target.value })} />
                                    </div>
                                    <div>
                                        <label className="form-label">Refund Amount</label>
                                        <input className="input-field" type="number" step="0.01" value={legacyForm.refund_amount} onChange={(e) => setLegacyForm({ ...legacyForm, refund_amount: e.target.value })} placeholder="0.00" />
                                    </div>
                                </div>
                                <div>
                                    <label className="form-label">Invoice Reference</label>
                                    <input className="input-field" value={legacyForm.invoice_ref} onChange={(e) => setLegacyForm({ ...legacyForm, invoice_ref: e.target.value })} placeholder="Original invoice #" />
                                </div>
                                <div>
                                    <label className="form-label">Return Reason</label>
                                    <textarea className="input-field resize-none" rows={2} value={legacyForm.reason} onChange={(e) => setLegacyForm({ ...legacyForm, reason: e.target.value })} placeholder="Describe the reason..." />
                                </div>
                                <div>
                                    <label className="form-label">Return Date</label>
                                    <input className="input-field" type="date" value={legacyForm.return_date} onChange={(e) => setLegacyForm({ ...legacyForm, return_date: e.target.value })} />
                                </div>
                            </div>
                            <div className="modal-footer">
                                <button type="button" onClick={() => setShowLegacyModal(false)} className="btn-ghost flex-1">{t('common.cancel')}</button>
                                <button type="submit" disabled={savingLegacy} className="btn-primary flex-1">
                                    {savingLegacy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                                    Process Return
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Returns;
