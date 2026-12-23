import { useState, useEffect, useReducer, useMemo, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { getCountryConfig } from '../config/countryConfig';
import { calculateInvoice } from '../utils/invoiceCalculationEngine';
import PricingModal from '../components/PricingModal';
import { ShieldAlert, Crown, AlertCircle } from 'lucide-react';
import {
    cacheProducts,
    getCachedProducts,
    queueOfflineInvoice,
    getPendingOfflineInvoices,
    removeOfflineInvoice,
    makeScopeKey,
    listHeldBills,
    saveHeldBill,
    deleteHeldBill,
    saveActiveDraft,
    getActiveDraft,
    clearActiveDraft
} from '../utils/offlineStore';

import POSHeader from '../components/pos/POSHeader';
import CustomerDetailsSection from '../components/pos/CustomerDetailsSection';
import ProductSearchBar from '../components/pos/ProductSearchBar';
import InvoiceItemsTable from '../components/pos/InvoiceItemsTable';
import PaymentSummaryPanel from '../components/pos/PaymentSummaryPanel';
import HeldBillsModal from '../components/pos/HeldBillsModal';
import InvoicePreviewModal from '../components/pos/InvoicePreviewModal';

function makeIdempotencyKey() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `pos_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function makeLineId() {
    return `line_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

const DEFAULT_CUSTOMER = {
    customer_id: null,
    customer_name: 'Walk-in Customer',
    customer_phone: '',
    customer_address: '',
    buyer_tax_id: '',
    is_counter_sale: true,
    save_to_customer_master: false
};

function createInitialBillState() {
    return {
        idempotencyKey: makeIdempotencyKey(),
        customer: { ...DEFAULT_CUSTOMER },
        items: [],
        globalDiscount: 0,
        discountCodeState: null,
        paymentMethod: 'cash',
        financeCompany: '',
        paidAmount: '',
        paidEdited: false,
        notes: ''
    };
}

function billReducer(state, action) {
    switch (action.type) {
        case 'RESET_BILL':
            return createInitialBillState();

        case 'HYDRATE_DRAFT': {
            const d = action.payload || {};
            const draftCountry = (action.country || 'AE').toUpperCase();
            const hydratedItems = Array.isArray(d.items)
                ? d.items.map((it) => (draftCountry === 'IN' ? { ...it, tax_pricing_mode: 'inclusive' } : it))
                : [];
            return {
                idempotencyKey: d.idempotencyKey || makeIdempotencyKey(),
                customer: { ...DEFAULT_CUSTOMER, ...(d.customer || {}) },
                items: hydratedItems,
                globalDiscount: d.globalDiscount ?? 0,
                discountCodeState: d.discountCodeState || null,
                paymentMethod: d.paymentMethod || 'cash',
                financeCompany: d.financeCompany || '',
                paidAmount: d.paidAmount ?? '',
                paidEdited: Boolean(d.paidEdited),
                notes: d.notes || ''
            };
        }

        case 'UPDATE_CUSTOMER_FIELD': {
            const { field, value } = action;
            const nextCustomer = { ...state.customer, [field]: value };
            const hasLocationOrTaxId = Boolean(
                (nextCustomer.customer_address && nextCustomer.customer_address.trim()) ||
                (nextCustomer.buyer_tax_id && nextCustomer.buyer_tax_id.trim())
            );
            if (field === 'customer_address' || field === 'buyer_tax_id') {
                nextCustomer.is_counter_sale = !hasLocationOrTaxId;
            }
            if ((field === 'customer_name' || field === 'customer_phone') && !nextCustomer.customer_id && value) {
                // Keep counter sale unless address/GSTIN entered
            }
            return { ...state, customer: nextCustomer };
        }

        case 'SELECT_CUSTOMER': {
            const c = action.customer;
            const hasAddress = Boolean(c.address && String(c.address).trim());
            return {
                ...state,
                customer: {
                    customer_id: c.id || null,
                    customer_name: c.name || 'Walk-in Customer',
                    customer_phone: c.phone || '',
                    customer_address: c.address || '',
                    buyer_tax_id: c.buyer_tax_id || '',
                    is_counter_sale: !hasAddress,
                    save_to_customer_master: false
                }
            };
        }

        case 'RESET_WALK_IN':
            return {
                ...state,
                customer: { ...DEFAULT_CUSTOMER }
            };

        case 'ADD_PRODUCT': {
            const { product, shopDefaultMode, country: billCountry = 'AE' } = action;
            const stockLimit = product.is_bundle ? null : Number(product.stock_quantity ?? 0);
            const existingIndex = state.items.findIndex(
                (item) => item.product_id === product.id && !item.is_rate_overridden
            );

            if (existingIndex >= 0) {
                const existing = state.items[existingIndex];
                if (stockLimit !== null && existing.quantity >= stockLimit) {
                    return state;
                }
                const nextItems = [...state.items];
                nextItems[existingIndex] = {
                    ...existing,
                    quantity: existing.quantity + 1
                };
                return { ...state, items: nextItems };
            }

            if (stockLimit !== null && stockLimit <= 0) {
                return state;
            }

            const catalogPrice = Number(product.selling_price || 0);
            const rawRate = product.tax_rate;
            const normalizedRate = rawRate !== null && rawRate !== undefined && rawRate !== ''
                ? Number(rawRate)
                : null;
            const catalogMode = product.tax_pricing_mode || null;
            const posPricingMode = billCountry === 'IN'
                ? 'inclusive'
                : (catalogMode || shopDefaultMode || (billCountry === 'KW' ? 'exclusive' : null));

            const newItem = {
                line_id: makeLineId(),
                product_id: product.id,
                item_name: product.name,
                sku: product.sku || product.barcode || '',
                hsn_sac: product.hsn_sac || '',
                unit: product.unit || 'PCS',
                available_stock: stockLimit,
                is_bundle: Boolean(product.is_bundle),
                cost_price: Number(product.cost_price || 0),
                mrp: product.mrp ? Number(product.mrp) : null,
                catalog_price: catalogPrice,
                unit_price: catalogPrice,
                entered_unit_price: catalogPrice,
                quantity: 1,
                discount: 0,
                tax_category: product.tax_category || 'standard',
                tax_rate: normalizedRate,
                master_pricing_mode: catalogMode,
                catalog_tax_pricing_mode: posPricingMode,
                tax_pricing_mode: posPricingMode,
                is_rate_overridden: false,
                is_custom_item: false
            };

            return { ...state, items: [...state.items, newItem] };
        }

        case 'ADD_CUSTOM_ITEM': {
            const { country } = action;
            const defaultRate = country === 'IN' ? 0.18 : (country === 'AE' ? 0.05 : 0);
            const posMode = country === 'KW' ? 'exclusive' : 'inclusive';
            const newItem = {
                line_id: makeLineId(),
                product_id: null,
                item_name: 'Custom Item / Service',
                sku: '',
                hsn_sac: '',
                unit: 'PCS',
                available_stock: null,
                is_bundle: false,
                cost_price: 0,
                mrp: null,
                catalog_price: null,
                unit_price: 0,
                entered_unit_price: 0,
                quantity: 1,
                discount: 0,
                tax_category: 'standard',
                tax_rate: defaultRate,
                master_pricing_mode: null,
                catalog_tax_pricing_mode: posMode,
                tax_pricing_mode: posMode,
                is_rate_overridden: false,
                is_custom_item: true
            };
            return { ...state, items: [...state.items, newItem] };
        }

        case 'UPDATE_ITEM': {
            const { index, patch } = action;
            if (index < 0 || index >= state.items.length) return state;
            const nextItems = [...state.items];
            nextItems[index] = { ...nextItems[index], ...patch };
            return { ...state, items: nextItems };
        }

        case 'REMOVE_ITEM': {
            return {
                ...state,
                items: state.items.filter((_, idx) => idx !== action.index)
            };
        }

        case 'SET_FIELD':
            return { ...state, [action.field]: action.value };

        default:
            return state;
    }
}

const POS = () => {
    const { user, setUser } = useAuth();
    const { t } = useTranslation();

    const [shopProfile, setShopProfile] = useState(user?.shop || {});
    const [products, setProducts] = useState([]);
    const [nextInvoiceNumber, setNextInvoiceNumber] = useState(null);
    const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
    const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
    const [syncingOffline, setSyncingOffline] = useState(false);

    const [billState, dispatch] = useReducer(billReducer, undefined, createInitialBillState);
    const [draftLoaded, setDraftLoaded] = useState(false);
    const [heldBills, setHeldBills] = useState([]);
    const [isHeldModalOpen, setIsHeldModalOpen] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [toast, setToast] = useState(null);
    const [completedInvoice, setCompletedInvoice] = useState(null);
    const [isPricingOpen, setIsPricingOpen] = useState(false);

    const productSearchRef = useRef(null);
    const customerSearchRef = useRef(null);
    const paidInputRef = useRef(null);

    const isAdmin = user?.role === 'admin';
    const userRef = useRef(user);
    const setUserRef = useRef(setUser);
    useEffect(() => {
        userRef.current = user;
        setUserRef.current = setUser;
    }, [user, setUser]);

    const shop = useMemo(
        () => (shopProfile && shopProfile.id ? shopProfile : (user?.shop || {})),
        [shopProfile, user?.shop]
    );
    const isDemo = Boolean(shop?.is_demo || user?.is_demo);
    const demoUsage = useMemo(() => {
        if (!isDemo) return null;
        if (shop?.demo_usage) return shop.demo_usage;
        const limit = Math.max(1, Number(shop?.demo_invoice_limit || 10));
        const used = Math.max(0, Number(shop?.demo_invoices_used || 0));
        const remaining = Math.max(0, limit - used);
        return { is_demo: true, used, limit, remaining, limit_reached: remaining <= 0 };
    }, [isDemo, shop]);
    const demoLimitReached = Boolean(isDemo && demoUsage?.limit_reached);
    const country = (shop?.country || 'AE').toUpperCase();
    const countryConfig = useMemo(() => getCountryConfig(country), [country]);
    const currency = shop?.currency || countryConfig.currency || 'AED';
    const scopeKey = useMemo(() => makeScopeKey(shop?.id, user?.id), [shop?.id, user?.id]);

    const showToast = useCallback((type, message) => {
        setToast({ type, message });
        setTimeout(() => setToast(null), 3500);
    }, []);

    const refreshPendingOffline = useCallback(async () => {
        const pending = await getPendingOfflineInvoices();
        setPendingOfflineCount(pending.length);
    }, []);

    const refreshHeldBills = useCallback(async () => {
        const list = await listHeldBills(scopeKey);
        setHeldBills(list);
    }, [scopeKey]);

    const loadCatalog = useCallback(async () => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            const cached = await getCachedProducts();
            setProducts(cached);
            return;
        }
        try {
            const res = await api.get('/products');
            const list = Array.isArray(res.data) ? res.data : [];
            setProducts(list);
            await cacheProducts(list);
        } catch {
            const cached = await getCachedProducts();
            setProducts(cached);
        }
    }, []);

    const loadProfileAndSequence = useCallback(async () => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) return;
        try {
            const [profileRes, invRes] = await Promise.all([
                api.get('/auth/profile'),
                api.get('/invoices?page=1&limit=1')
            ]);
            if (profileRes.data?.shop) {
                setShopProfile(profileRes.data.shop);
                if (setUserRef.current && userRef.current) {
                    setUserRef.current({
                        ...userRef.current,
                        username: profileRes.data.user?.username || userRef.current.username,
                        shop: profileRes.data.shop
                    });
                }
            }
            const invList = invRes.data?.data || invRes.data?.invoices || invRes.data?.rows || [];
            if (Array.isArray(invList) && invList.length > 0 && invList[0].invoice_number) {
                setNextInvoiceNumber(Number(invList[0].invoice_number) + 1);
            } else {
                setNextInvoiceNumber(1);
            }
        } catch {
            // Non-fatal in offline/degraded mode
        }
    }, []);

    // Hydrate profile, catalog, offline counts, held bills & local active draft
    useEffect(() => {
        loadCatalog();
        loadProfileAndSequence();
        refreshPendingOffline();
        refreshHeldBills();

        getActiveDraft(scopeKey).then((savedDraft) => {
            if (savedDraft && (savedDraft.items?.length > 0 || savedDraft.customer?.customer_phone || savedDraft.customer?.customer_address)) {
                dispatch({ type: 'HYDRATE_DRAFT', payload: savedDraft, country });
            }
            setDraftLoaded(true);
        });
    }, [scopeKey, country, loadCatalog, loadProfileAndSequence, refreshHeldBills, refreshPendingOffline]);

    // Auto-persist local draft (debounced)
    useEffect(() => {
        if (!draftLoaded) return undefined;
        const timer = setTimeout(() => {
            saveActiveDraft(scopeKey, billState);
        }, 300);
        return () => clearTimeout(timer);
    }, [billState, scopeKey, draftLoaded]);

    // Online / Offline connectivity listeners
    useEffect(() => {
        const handleOnline = () => {
            setIsOnline(true);
            loadProfileAndSequence();
            loadCatalog();
            refreshPendingOffline();
        };
        const handleOffline = () => setIsOnline(false);

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);
        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
        };
    }, [loadCatalog, loadProfileAndSequence, refreshPendingOffline]);

    // Authoritative Frontend Live Calculation Engine (Strict parity with backend)
    const manualGlobalDiscount = parseFloat(billState.globalDiscount || 0) || 0;
    const couponAmount = parseFloat(billState.discountCodeState?.discount_amount || 0) || 0;
    const couponScope = billState.discountCodeState?.tax_scope || 'pre_tax';
    const preTaxGlobalDiscount = manualGlobalDiscount + (couponScope === 'pre_tax' ? couponAmount : 0);
    const postTaxCouponDiscount = couponScope === 'post_tax' ? couponAmount : 0;

    const previewCalculation = useMemo(() => {
        return calculateInvoice({
            items: billState.items,
            shop: { ...shop, country },
            globalDiscount: preTaxGlobalDiscount,
            postTaxDiscount: postTaxCouponDiscount,
            paidAmount: 0,
            sellerState: shop.state || shop.address || '',
            buyerTaxId: billState.customer.buyer_tax_id || '',
            buyerAddress: billState.customer.customer_address || '',
            isCounterSale: Boolean(billState.customer.is_counter_sale),
            strict: false
        });
    }, [billState.items, shop, country, preTaxGlobalDiscount, postTaxCouponDiscount, billState.customer]);

    const effectivePaidAmount = useMemo(() => {
        if (!billState.paidEdited) {
            return previewCalculation.totals.grand_total;
        }
        return billState.paidAmount === '' ? 0 : Math.max(0, parseFloat(billState.paidAmount) || 0);
    }, [billState.paidEdited, billState.paidAmount, previewCalculation.totals.grand_total]);

    const calculation = useMemo(() => {
        return {
            ...previewCalculation,
            totals: {
                ...previewCalculation.totals,
                paid_amount: effectivePaidAmount,
                due_amount: Math.max(0, Math.round((previewCalculation.totals.grand_total - effectivePaidAmount) * Math.pow(10, countryConfig.currencyDecimals)) / Math.pow(10, countryConfig.currencyDecimals))
            }
        };
    }, [previewCalculation, effectivePaidAmount, countryConfig.currencyDecimals]);

    const handleAddProduct = useCallback((product) => {
        const stockLimit = product.is_bundle ? null : Number(product.stock_quantity ?? 0);
        const existing = billState.items.find((i) => i.product_id === product.id && !i.is_rate_overridden);
        if (stockLimit !== null && ((existing && existing.quantity >= stockLimit) || (!existing && stockLimit <= 0))) {
            showToast('error', `${t('pos.errors.insufficient_stock')}: ${product.name}`);
            return false;
        }
        dispatch({
            type: 'ADD_PRODUCT',
            product,
            country,
            shopDefaultMode: shop?.default_tax_pricing_mode || null
        });
        return true;
    }, [billState.items, country, shop?.default_tax_pricing_mode, showToast, t]);

    const handleNewBill = useCallback(async () => {
        if (billState.items.length > 0 && !window.confirm('Discard current items and start a new bill?')) {
            return;
        }
        dispatch({ type: 'RESET_BILL' });
        await clearActiveDraft(scopeKey);
        setTimeout(() => productSearchRef.current?.focus(), 60);
    }, [billState.items.length, scopeKey]);

    const handleHoldBill = useCallback(async () => {
        if (billState.items.length === 0) return;
        await saveHeldBill(scopeKey, billState, billState.customer.customer_name);
        dispatch({ type: 'RESET_BILL' });
        await clearActiveDraft(scopeKey);
        await refreshHeldBills();
        showToast('success', 'Bill parked in local Held Bills');
    }, [billState, scopeKey, refreshHeldBills, showToast]);

    const handleRestoreHeldBill = async (hb) => {
        if (billState.items.length > 0 && !window.confirm('Replace current active items with held bill?')) {
            return;
        }
        dispatch({ type: 'HYDRATE_DRAFT', payload: hb.data, country });
        await deleteHeldBill(hb.id, scopeKey);
        await refreshHeldBills();
        setIsHeldModalOpen(false);
    };

    const handleDeleteHeldBill = async (id) => {
        await deleteHeldBill(id, scopeKey);
        await refreshHeldBills();
    };

    const handleSyncOffline = async () => {
        const pending = await getPendingOfflineInvoices();
        if (pending.length === 0) return;
        setSyncingOffline(true);
        try {
            const res = await api.post('/invoices/sync-offline', { offlineInvoices: pending });
            const { synced = [], failed = [] } = res.data || {};
            for (const s of synced) {
                if (s.client_id) await removeOfflineInvoice(s.client_id);
            }
            await refreshPendingOffline();
            await loadCatalog();
            await loadProfileAndSequence();
            if (failed.length > 0) {
                showToast('error', `Synced ${synced.length}, failed ${failed.length}: ${failed[0].error}`);
            } else {
                showToast('success', `Synced ${synced.length} offline invoice(s)`);
            }
        } catch (err) {
            showToast('error', err.response?.data?.error || 'Offline sync failed');
        } finally {
            setSyncingOffline(false);
        }
    };

    const handleSaveInvoice = useCallback(async () => {
        if (billState.items.length === 0) return;
        if (demoLimitReached) {
            showToast('error', `Demo limit reached (${demoUsage?.used || 10}/${demoUsage?.limit || 10} invoices used).`);
            return;
        }
        if (calculation.meta.errors.length > 0) {
            showToast('error', calculation.meta.errors[0].message);
            return;
        }

        setSubmitting(true);
        const payload = {
            idempotency_key: billState.idempotencyKey,
            customer_id: billState.customer.customer_id || null,
            customer_name: billState.customer.customer_name?.trim() || 'Walk-in Customer',
            customer_phone: billState.customer.customer_phone?.trim() || null,
            customer_address: billState.customer.customer_address?.trim() || null,
            buyer_tax_id: billState.customer.buyer_tax_id?.trim() || null,
            is_counter_sale: Boolean(billState.customer.is_counter_sale),
            save_to_customer_master: Boolean(billState.customer.save_to_customer_master),
            payment_method: billState.paymentMethod,
            finance_company: billState.paymentMethod === 'finance' ? (billState.financeCompany?.trim() || null) : null,
            discount: manualGlobalDiscount,
            discount_code: billState.discountCodeState?.code || null,
            paid_amount: effectivePaidAmount,
            notes: billState.notes?.trim() || null,
            items: billState.items.map((item) => ({
                product_id: item.product_id || null,
                item_name: item.item_name,
                sku: item.sku || '',
                hsn_sac: item.hsn_sac || '',
                unit: item.unit || 'PCS',
                unit_price: Number(item.entered_unit_price ?? item.unit_price ?? 0),
                entered_unit_price: Number(item.entered_unit_price ?? item.unit_price ?? 0),
                cost_price: Number(item.cost_price || 0),
                mrp: item.mrp !== null && item.mrp !== undefined ? Number(item.mrp) : null,
                quantity: parseInt(item.quantity, 10) || 1,
                discount: Number(item.discount || 0),
                tax_category: item.tax_category || 'standard',
                tax_pricing_mode: item.is_rate_overridden ? 'inclusive' : (item.tax_pricing_mode || null),
                is_rate_overridden: Boolean(item.is_rate_overridden),
                tax_rate: item.tax_rate !== null && item.tax_rate !== undefined && item.tax_rate !== '' ? Number(item.tax_rate) : null,
                is_custom_item: Boolean(item.is_custom_item)
            }))
        };

        try {
            if (!isOnline) {
                if (isDemo) {
                    showToast('error', 'Offline invoice queueing is disabled at demo checkout without verified remaining allowance. Connect to finalize within the 10-invoice limit.');
                    return;
                }
                await queueOfflineInvoice(payload);
                await refreshPendingOffline();
                await clearActiveDraft(scopeKey);
                dispatch({ type: 'RESET_BILL' });
                showToast('success', 'Saved to Offline Queue (will sync when online)');
                return;
            }

            const res = await api.post('/invoices', payload);
            const savedInvoice = res.data;
            setCompletedInvoice(savedInvoice);
            setNextInvoiceNumber((prev) => (savedInvoice.invoice_number ? Number(savedInvoice.invoice_number) + 1 : (prev ? prev + 1 : 2)));
            if (savedInvoice.demo_usage) {
                setShopProfile((prev) => ({
                    ...prev,
                    demo_invoices_used: savedInvoice.demo_usage.used,
                    demo_invoice_limit: savedInvoice.demo_usage.limit,
                    demo_usage: savedInvoice.demo_usage
                }));
            }
            dispatch({ type: 'RESET_BILL' });
            await clearActiveDraft(scopeKey);
            loadCatalog();
            loadProfileAndSequence();
        } catch (err) {
            if (err.response?.data?.demo_usage) {
                const du = err.response.data.demo_usage;
                setShopProfile((prev) => ({
                    ...prev,
                    demo_invoices_used: du.used,
                    demo_invoice_limit: du.limit,
                    demo_usage: du
                }));
            }
            if (!err.response && typeof navigator !== 'undefined' && !navigator.onLine && !isDemo) {
                await queueOfflineInvoice(payload);
                await refreshPendingOffline();
                await clearActiveDraft(scopeKey);
                dispatch({ type: 'RESET_BILL' });
                showToast('success', 'Network lost: Invoice queued locally for sync');
            } else {
                showToast('error', err.response?.data?.message || err.response?.data?.error || t('pos.errors.checkout_failed'));
            }
        } finally {
            setSubmitting(false);
        }
    }, [
        billState,
        calculation.meta.errors,
        demoLimitReached,
        demoUsage,
        effectivePaidAmount,
        isDemo,
        isOnline,
        loadCatalog,
        loadProfileAndSequence,
        manualGlobalDiscount,
        refreshPendingOffline,
        scopeKey,
        showToast,
        t
    ]);

    // Global Workstation Keyboard Shortcuts
    useEffect(() => {
        const handleGlobalKeyDown = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                productSearchRef.current?.focus();
            } else if (e.key === 'F2') {
                e.preventDefault();
                customerSearchRef.current?.focus();
            } else if (e.key === 'F4') {
                e.preventDefault();
                paidInputRef.current?.focus();
            } else if (e.key === 'F6' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) {
                e.preventDefault();
                if (!completedInvoice && !isHeldModalOpen && !demoLimitReached && billState.items.length > 0 && calculation.meta.errors.length === 0 && !submitting) {
                    handleSaveInvoice();
                }
            } else if (e.key === 'F7') {
                e.preventDefault();
                if (!completedInvoice && billState.items.length > 0) {
                    handleHoldBill();
                }
            } else if (e.key === 'Escape') {
                if (isHeldModalOpen) setIsHeldModalOpen(false);
                if (completedInvoice) setCompletedInvoice(null);
            }
        };

        window.addEventListener('keydown', handleGlobalKeyDown);
        return () => window.removeEventListener('keydown', handleGlobalKeyDown);
    }, [billState.items.length, calculation.meta.errors.length, completedInvoice, demoLimitReached, handleHoldBill, handleSaveInvoice, isHeldModalOpen, submitting]);

    const todayStr = new Date().toLocaleDateString(country === 'IN' ? 'en-IN' : 'en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
    });

    return (
        <div className="bg-[#F1F4F9] min-h-full p-4 sm:p-5 space-y-4 pb-8 print:p-0 print:bg-white">
            {/* Non-blocking Toast Alert */}
            {toast && (
                <div className={`fixed bottom-5 end-5 z-50 px-4 py-3 rounded-xl shadow-lg text-xs font-bold border animate-fade-in print:hidden ${toast.type === 'error' ? 'bg-red-600 text-white border-red-700' : 'bg-emerald-600 text-white border-emerald-700'}`}>
                    {toast.message}
                </div>
            )}

            <div className={completedInvoice ? 'print:hidden space-y-4' : 'space-y-4'}>
                {/* A. Header */}
                <POSHeader
                    nextInvoiceLabel={nextInvoiceNumber ? `#${String(nextInvoiceNumber).padStart(4, '0')}` : 'DRAFT'}
                    invoiceDate={todayStr}
                    cashierName={user?.username || 'Cashier'}
                    cashierRole={user?.role}
                    isOnline={isOnline}
                    pendingOfflineCount={pendingOfflineCount}
                    syncingOffline={syncingOffline}
                    heldBillsCount={heldBills.length}
                    hasItems={billState.items.length > 0}
                    onNewBill={handleNewBill}
                    onHoldBill={handleHoldBill}
                    onOpenHeldBills={() => setIsHeldModalOpen(true)}
                    onSyncOffline={handleSyncOffline}
                />

                {/* Demo Allowance Indicator & Regional Registration Alert */}
                {isDemo && demoUsage && (
                    <div className={`rounded-2xl px-4 py-3 border flex flex-wrap items-center justify-between gap-3 ${demoLimitReached ? 'bg-rose-50 border-rose-200 text-rose-900' : 'bg-white border-slate-200 text-slate-900 shadow-xs'}`}>
                        <div className="flex items-center gap-3">
                            <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 ${demoLimitReached ? 'bg-rose-100 text-rose-700' : 'bg-amber-50 text-amber-600'}`}>
                                <ShieldAlert className="w-5 h-5" />
                            </div>
                            <div>
                                <p className="text-xs font-black uppercase tracking-wide">
                                    Demo Invoice Allowance · {demoUsage.used} / {demoUsage.limit} invoices used
                                </p>
                                <p className="text-xs font-semibold text-slate-600 mt-0.5">
                                    {demoLimitReached
                                        ? 'Lifetime demo allowance reached. Existing invoices stay accessible, or create a store account to continue billing.'
                                        : `${demoUsage.remaining} invoice${demoUsage.remaining === 1 ? '' : 's'} remaining (held bills & local drafts do not count)`}
                                </p>
                            </div>
                        </div>
                        <div className="flex items-center gap-3">
                            <div className="w-28 h-2 bg-slate-100 rounded-full overflow-hidden hidden sm:block">
                                <div
                                    className={`h-full transition-all ${demoLimitReached ? 'bg-rose-600' : demoUsage.used >= 8 ? 'bg-amber-500' : 'bg-[#2563EB]'}`}
                                    style={{ width: `${Math.min(100, (demoUsage.used / demoUsage.limit) * 100)}%` }}
                                />
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsPricingOpen(true)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800 text-xs font-black transition-all"
                            >
                                <Crown className="w-3.5 h-3.5 text-amber-300" />
                                <span>Upgrade to Premium</span>
                            </button>
                        </div>
                    </div>
                )}

                {country === 'IN' && !shop?.state && !shop?.gstin && (
                    <div className="rounded-2xl px-4 py-3 bg-amber-50 border border-amber-200 text-xs font-bold text-amber-800 flex items-center justify-between gap-3">
                        <span className="flex items-center gap-2">
                            <AlertCircle className="w-4 h-4 flex-shrink-0" />
                            <span>Seller State or GSTIN is required for India GST billing (CGST/SGST vs IGST).</span>
                        </span>
                        <Link to="/profile" className="text-blue-700 underline font-black flex-shrink-0">
                            Configure in Profile
                        </Link>
                    </div>
                )}

                {/* Responsive Two-Column Desktop Workstation: Billing Left (8 cols) / Payment Right (4 cols) */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                    <div className="lg:col-span-8 space-y-4">
                        {/* B. Customer Details — First Section */}
                        <CustomerDetailsSection
                            customer={billState.customer}
                            country={country}
                            countryConfig={countryConfig}
                            isAdmin={isAdmin}
                            searchInputRef={customerSearchRef}
                            onChange={(field, value) => dispatch({ type: 'UPDATE_CUSTOMER_FIELD', field, value })}
                            onSelectCustomer={(customer) => dispatch({ type: 'SELECT_CUSTOMER', customer })}
                            onResetWalkIn={() => dispatch({ type: 'RESET_WALK_IN' })}
                        />

                        {/* C. Product Selection — Second Section */}
                        <ProductSearchBar
                            products={products}
                            shop={shop}
                            currency={currency}
                            isAdmin={isAdmin}
                            isDemo={isDemo}
                            searchInputRef={productSearchRef}
                            onAddProduct={handleAddProduct}
                            onAddCustomItem={() => dispatch({ type: 'ADD_CUSTOM_ITEM', country })}
                        />

                        {/* D. Invoice Items — Main Billing Workspace */}
                        <InvoiceItemsTable
                            items={billState.items}
                            calcItems={calculation.items}
                            meta={calculation.meta}
                            shop={shop}
                            currency={currency}
                            isAdmin={isAdmin}
                            onUpdateItem={(index, patch) => dispatch({ type: 'UPDATE_ITEM', index, patch })}
                            onRemoveItem={(index) => dispatch({ type: 'REMOVE_ITEM', index })}
                        />
                    </div>

                    {/* E. Payment Summary Panel — Right Desktop Column / Stacked Mobile */}
                    <div className="lg:col-span-4">
                        <PaymentSummaryPanel
                            calculation={calculation}
                            currency={currency}
                            country={country}
                            shop={shop}
                            globalDiscount={billState.globalDiscount}
                            discountCodeState={billState.discountCodeState}
                            paymentMethod={billState.paymentMethod}
                            financeCompany={billState.financeCompany}
                            paidAmount={billState.paidEdited ? billState.paidAmount : String(Number(calculation.totals.grand_total || 0).toFixed(countryConfig.currencyDecimals))}
                            notes={billState.notes}
                            hasItems={billState.items.length > 0}
                            submitting={submitting}
                            demoLimitReached={demoLimitReached}
                            demoUsage={demoUsage}
                            paidInputRef={paidInputRef}
                            onGlobalDiscountChange={(val) => dispatch({ type: 'SET_FIELD', field: 'globalDiscount', value: val })}
                            onApplyDiscountCode={(dcData) => dispatch({ type: 'SET_FIELD', field: 'discountCodeState', value: { code: dcData.code, discount_amount: dcData.discount_amount, tax_scope: dcData.tax_scope || 'pre_tax' } })}
                            onClearDiscountCode={() => dispatch({ type: 'SET_FIELD', field: 'discountCodeState', value: null })}
                            onPaymentMethodChange={(val) => dispatch({ type: 'SET_FIELD', field: 'paymentMethod', value: val })}
                            onFinanceCompanyChange={(val) => dispatch({ type: 'SET_FIELD', field: 'financeCompany', value: val })}
                            onPaidAmountChange={(val) => {
                                dispatch({ type: 'SET_FIELD', field: 'paidEdited', value: true });
                                dispatch({ type: 'SET_FIELD', field: 'paidAmount', value: val });
                            }}
                            onNotesChange={(val) => dispatch({ type: 'SET_FIELD', field: 'notes', value: val })}
                            onSaveInvoice={handleSaveInvoice}
                            onHoldBill={handleHoldBill}
                            onOpenPricing={() => setIsPricingOpen(true)}
                        />
                    </div>
                </div>
            </div>

            {isHeldModalOpen && (
                <HeldBillsModal
                    heldBills={heldBills}
                    currency={currency}
                    onClose={() => setIsHeldModalOpen(false)}
                    onRestore={handleRestoreHeldBill}
                    onDelete={handleDeleteHeldBill}
                />
            )}

            {completedInvoice && (
                <InvoicePreviewModal
                    invoice={completedInvoice}
                    shop={shop}
                    onNewBill={() => {
                        setCompletedInvoice(null);
                        setTimeout(() => productSearchRef.current?.focus(), 60);
                    }}
                    onClose={() => setCompletedInvoice(null)}
                />
            )}

            <PricingModal
                isOpen={isPricingOpen}
                onClose={() => setIsPricingOpen(false)}
            />
        </div>
    );
};

export default POS;
