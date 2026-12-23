import { useState, useMemo, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, Barcode, Plus, Package, AlertTriangle, Check } from 'lucide-react';
import { formatCurrency } from '../../utils/currencyUtils';

const ProductSearchBar = ({
    products = [],
    shop = {},
    currency = 'INR',
    isAdmin = false,
    isDemo = false,
    searchInputRef,
    onAddProduct,
    onAddCustomItem
}) => {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [isOpen, setIsOpen] = useState(false);
    const [highlightIndex, setHighlightIndex] = useState(0);
    const [feedback, setFeedback] = useState(null);
    const containerRef = useRef(null);

    const country = (shop?.country || 'AE').toUpperCase();
    const isTaxActive = (country === 'IN' && shop?.gst_enabled !== false) || (country === 'AE' && shop?.vat_enabled !== false);

    // Ranked instant filtering by exact barcode/sku -> prefix -> substring match
    const matches = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return [];
        const scored = [];
        for (const p of products) {
            const name = (p.name || '').toLowerCase();
            const sku = (p.sku || '').toLowerCase();
            const barcode = (p.barcode || '').toLowerCase();
            if (barcode === q || sku === q) {
                scored.push({ product: p, score: 0 });
            } else if (sku.startsWith(q) || barcode.startsWith(q) || name.startsWith(q)) {
                scored.push({ product: p, score: 1 });
            } else if (name.includes(q) || sku.includes(q) || barcode.includes(q)) {
                scored.push({ product: p, score: 2 });
            }
        }
        scored.sort((a, b) => a.score - b.score || a.product.name.localeCompare(b.product.name));
        return scored.slice(0, 14).map((s) => s.product);
    }, [products, query]);

    useEffect(() => {
        setHighlightIndex(0);
    }, [query]);

    useEffect(() => {
        const handleOutside = (e) => {
            if (containerRef.current && !containerRef.current.contains(e.target)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, []);

    const showAddedToast = (msg) => {
        setFeedback(msg);
        setTimeout(() => setFeedback(null), 1600);
    };

    const selectProduct = (product) => {
        const ok = onAddProduct(product);
        if (ok) {
            showAddedToast(product.name);
            setQuery('');
            setIsOpen(false);
        }
    };

    const handleKeyDown = (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!isOpen && matches.length > 0) setIsOpen(true);
            setHighlightIndex((i) => Math.min(i + 1, Math.max(0, matches.length - 1)));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightIndex((i) => Math.max(i - 1, 0));
        } else if (e.key === 'Escape') {
            setIsOpen(false);
        } else if (e.key === 'Enter') {
            const trimmed = query.trim();
            if (!trimmed) return;
            e.preventDefault();

            // Priority 1: Exact barcode or SKU match for USB barcode scanners
            const lower = trimmed.toLowerCase();
            const exact = products.find(
                (p) => (p.barcode && p.barcode.toLowerCase() === lower) || (p.sku && p.sku.toLowerCase() === lower)
            );
            if (exact) {
                selectProduct(exact);
                return;
            }

            // Priority 2: Selected dropdown row
            if (matches[highlightIndex]) {
                selectProduct(matches[highlightIndex]);
            }
        }
    };

    return (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs" ref={containerRef}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-[#172B4D] text-white flex items-center justify-center">
                        <Barcode className="w-4 h-4" />
                    </div>
                    <h2 className="text-sm font-black text-[#172B4D] uppercase tracking-wide">
                        {t('pos.product_search')}
                    </h2>
                    {feedback && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold animate-fade-in">
                            <Check className="w-3 h-3" /> Added: {feedback}
                        </span>
                    )}
                </div>

                <div className="flex items-center gap-2">
                    <span className="hidden md:inline text-[11px] font-semibold text-slate-400">
                        Ctrl+K to focus · Scan barcode & press Enter
                    </span>
                    {isAdmin && !isDemo && (
                        <button
                            type="button"
                            onClick={onAddCustomItem}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 text-xs font-bold transition-all"
                        >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{t('pos.add_custom_item')}</span>
                        </button>
                    )}
                </div>
            </div>

            <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => {
                        setQuery(e.target.value);
                        setIsOpen(Boolean(e.target.value.trim()));
                    }}
                    onFocus={() => query.trim() && setIsOpen(true)}
                    onKeyDown={handleKeyDown}
                    placeholder={t('pos.search_placeholder')}
                    aria-label={t('pos.product_search')}
                    className="w-full ps-10 pe-4 py-2.5 bg-slate-50 border-2 border-slate-200 rounded-xl text-sm font-semibold text-slate-900 placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#2563EB] transition-all"
                />

                {isOpen && query.trim() && (
                    <div className="absolute z-30 start-0 end-0 mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-xl max-h-80 overflow-y-auto divide-y divide-slate-100">
                        {matches.length === 0 ? (
                            <div className="px-4 py-6 text-center text-slate-400 text-xs font-semibold">
                                <Package className="w-5 h-5 mx-auto mb-1 opacity-50" />
                                {t('pos.no_products')}
                            </div>
                        ) : (
                            matches.map((product, idx) => {
                                const isOut = !product.is_bundle && Number(product.stock_quantity || 0) <= 0;
                                const rawRate = product.tax_rate;
                                const needsConfig = isTaxActive && (product.tax_category || 'standard') === 'standard' && (
                                    rawRate === null || rawRate === undefined || rawRate === '' || (country !== 'IN' && !product.tax_pricing_mode && !shop?.default_tax_pricing_mode)
                                );
                                const rateLabel = product.tax_category === 'exempt'
                                    ? 'Exempt'
                                    : product.tax_category === 'zero_rated'
                                        ? '0%'
                                        : rawRate !== null && rawRate !== undefined && rawRate !== ''
                                            ? `${Math.round((Number(rawRate) > 1 ? Number(rawRate) : Number(rawRate) * 100) * 100) / 100}%`
                                            : null;

                                return (
                                    <button
                                        key={product.id}
                                        type="button"
                                        onClick={() => selectProduct(product)}
                                        className={`w-full px-3.5 py-2.5 text-start flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 transition-colors ${idx === highlightIndex ? 'bg-blue-50/90' : 'hover:bg-slate-50'} ${isOut ? 'opacity-65' : ''}`}
                                    >
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2">
                                                <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                                                    {product.name}
                                                </span>
                                                {needsConfig && (
                                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                                        <AlertTriangle className="w-2.5 h-2.5" /> {t('pos.needs_tax_config')}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 font-medium mt-0.5">
                                                {product.sku && <span className="font-mono text-slate-700">SKU: {product.sku}</span>}
                                                {product.barcode && <span className="font-mono">BC: {product.barcode}</span>}
                                                {product.hsn_sac && <span className="font-mono">HSN: {product.hsn_sac}</span>}
                                                {rateLabel && <span className="text-[#024282] font-bold">Tax: {rateLabel}</span>}
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-4 flex-shrink-0">
                                            <div className="text-end">
                                                <p className="text-xs sm:text-sm font-black text-slate-900 tabular-nums">
                                                    {formatCurrency(product.selling_price, currency, true)}
                                                </p>
                                                <p className="text-[10px] text-slate-400 font-semibold">
                                                    per {product.unit || 'PCS'}{country === 'IN' ? ' · Incl. GST' : ''}
                                                </p>
                                            </div>
                                            <div className="min-w-[74px] text-end">
                                                {product.is_bundle ? (
                                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700">
                                                        Bundle
                                                    </span>
                                                ) : (
                                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isOut ? 'bg-red-100 text-red-700' : product.stock_quantity <= 5 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>
                                                        {isOut ? t('pos.stock.out_of_stock') : `${product.stock_quantity} ${product.unit || 'PCS'}`}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </button>
                                );
                            })
                        )}
                    </div>
                )}
            </div>
        </section>
    );
};

export default ProductSearchBar;
