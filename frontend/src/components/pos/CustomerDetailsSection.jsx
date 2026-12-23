import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
    User, Search, UserPlus, X, MapPin, Phone, FileText, Store, CheckSquare
} from 'lucide-react';
import api from '../../api/axios';
import QuickCustomerModal from './QuickCustomerModal';

const CustomerDetailsSection = ({
    customer,
    country = 'AE',
    countryConfig,
    isAdmin = false,
    searchInputRef,
    onChange,
    onSelectCustomer,
    onResetWalkIn
}) => {
    const { t } = useTranslation();
    const [searchQuery, setSearchQuery] = useState('');
    const [results, setResults] = useState([]);
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const [highlightIndex, setHighlightIndex] = useState(0);
    const [isQuickModalOpen, setIsQuickModalOpen] = useState(false);
    const wrapperRef = useRef(null);

    // Search customers by name or phone (debounced)
    useEffect(() => {
        const trimmed = searchQuery.trim();
        if (!trimmed) {
            setResults([]);
            return undefined;
        }
        const timer = setTimeout(async () => {
            try {
                const res = await api.get(`/customers?search=${encodeURIComponent(trimmed)}`);
                setResults(Array.isArray(res.data) ? res.data.slice(0, 10) : []);
                setHighlightIndex(0);
                setIsDropdownOpen(true);
            } catch {
                setResults([]);
            }
        }, 180);
        return () => clearTimeout(timer);
    }, [searchQuery]);

    // Close dropdown on outside click
    useEffect(() => {
        const handleOutside = (e) => {
            if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
                setIsDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, []);

    const handlePickCustomer = (cust) => {
        onSelectCustomer(cust);
        setSearchQuery('');
        setResults([]);
        setIsDropdownOpen(false);
    };

    const handleSearchKeyDown = (e) => {
        if (!isDropdownOpen || results.length === 0) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setHighlightIndex((i) => Math.min(i + 1, results.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHighlightIndex((i) => Math.max(i - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (results[highlightIndex]) {
                handlePickCustomer(results[highlightIndex]);
            }
        } else if (e.key === 'Escape') {
            setIsDropdownOpen(false);
        }
    };

    const showTaxIdField = country === 'IN' || country === 'AE';
    const taxIdLabel = countryConfig?.fields?.buyerTaxIdLabel || t('pos.buyer_tax_id');

    return (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
            {/* Section Title & Search / Quick Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-[#172B4D] text-white flex items-center justify-center">
                        <User className="w-4 h-4" />
                    </div>
                    <h2 className="text-sm font-black text-[#172B4D] uppercase tracking-wide">
                        {t('pos.customer_details')}
                    </h2>
                    {customer.customer_id && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {t('common.registered')}
                        </span>
                    )}
                    {!customer.customer_id && customer.is_counter_sale && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                            <Store className="w-3 h-3" /> {t('pos.walk_in')}
                        </span>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial sm:justify-end">
                    {/* Customer Lookup Searchbox */}
                    <div className="relative flex-1 sm:w-64" ref={wrapperRef}>
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                            ref={searchInputRef}
                            type="text"
                            value={searchQuery}
                            onChange={(e) => {
                                setSearchQuery(e.target.value);
                                if (!e.target.value.trim()) setIsDropdownOpen(false);
                            }}
                            onFocus={() => results.length > 0 && setIsDropdownOpen(true)}
                            onKeyDown={handleSearchKeyDown}
                            placeholder={t('pos.search_customer')}
                            aria-label={t('pos.search_customer')}
                            className="w-full ps-8 pe-7 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#024282] transition-all"
                        />
                        {searchQuery && (
                            <button
                                type="button"
                                onClick={() => { setSearchQuery(''); setResults([]); setIsDropdownOpen(false); }}
                                className="absolute end-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                            >
                                <X className="w-3.5 h-3.5" />
                            </button>
                        )}

                        {isDropdownOpen && results.length > 0 && (
                            <div className="absolute z-30 start-0 end-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-60 overflow-y-auto divide-y divide-slate-100">
                                {results.map((cust, idx) => (
                                    <button
                                        key={cust.id}
                                        type="button"
                                        onClick={() => handlePickCustomer(cust)}
                                        className={`w-full text-start px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors ${idx === highlightIndex ? 'bg-blue-50 text-[#024282]' : 'hover:bg-slate-50 text-slate-800'}`}
                                    >
                                        <div className="min-w-0">
                                            <p className="font-bold truncate">{cust.name}</p>
                                            {cust.address && (
                                                <p className="text-[11px] text-slate-400 truncate">{cust.address}</p>
                                            )}
                                        </div>
                                        {cust.phone && (
                                            <span className="font-mono text-[11px] font-semibold text-slate-500 flex-shrink-0">
                                                {cust.phone}
                                            </span>
                                        )}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    <button
                        type="button"
                        onClick={() => setIsQuickModalOpen(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-50 text-[#2563EB] border border-blue-200 hover:bg-blue-100 text-xs font-bold transition-all"
                    >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{t('pos.new_customer')}</span>
                    </button>

                    <button
                        type="button"
                        onClick={onResetWalkIn}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200 text-xs font-bold transition-all"
                        title="Reset to Walk-in Customer"
                    >
                        <Store className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">{t('pos.walk_in')}</span>
                    </button>
                </div>
            </div>

            {/* Compact Customer Entry Grid (Billing Address Only) */}
            <div className={`grid grid-cols-1 sm:grid-cols-2 ${showTaxIdField ? 'lg:grid-cols-12' : 'lg:grid-cols-10'} gap-2.5`}>
                <div className="lg:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        {t('pos.customer_name')}
                    </label>
                    <input
                        type="text"
                        value={customer.customer_name}
                        onChange={(e) => onChange('customer_name', e.target.value)}
                        placeholder={t('pos.customer_name_default')}
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none focus:bg-white focus:border-[#024282]"
                    />
                </div>

                <div className="lg:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        <span className="inline-flex items-center gap-1"><Phone className="w-3 h-3" /> {t('pos.customer_phone')}</span>
                    </label>
                    <input
                        type="text"
                        value={customer.customer_phone}
                        onChange={(e) => onChange('customer_phone', e.target.value)}
                        placeholder={t('common.optional')}
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:bg-white focus:border-[#024282]"
                    />
                </div>

                <div className={showTaxIdField ? 'lg:col-span-4' : 'lg:col-span-4'}>
                    <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                        <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" /> {t('pos.billing_address')}</span>
                    </label>
                    <input
                        type="text"
                        value={customer.customer_address}
                        onChange={(e) => onChange('customer_address', e.target.value)}
                        placeholder={country === 'IN' ? 'City, State (e.g. Jaipur, Rajasthan)' : t('common.optional')}
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:bg-white focus:border-[#024282]"
                    />
                </div>

                {showTaxIdField && (
                    <div className="lg:col-span-2">
                        <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                            <span className="inline-flex items-center gap-1"><FileText className="w-3 h-3" /> {taxIdLabel}</span>
                        </label>
                        <input
                            type="text"
                            value={customer.buyer_tax_id}
                            onChange={(e) => onChange('buyer_tax_id', e.target.value.toUpperCase())}
                            placeholder={t('common.optional')}
                            className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 uppercase outline-none focus:bg-white focus:border-[#024282]"
                        />
                    </div>
                )}
            </div>

            {/* Bottom Controls: Explicit Opt-In Save + Counter Walk-in Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-1.5 text-slate-600 font-semibold cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={Boolean(customer.is_counter_sale)}
                            disabled={Boolean(customer.customer_address?.trim() || customer.buyer_tax_id?.trim())}
                            onChange={(e) => onChange('is_counter_sale', e.target.checked)}
                            className="w-3.5 h-3.5 rounded text-[#024282] border-slate-300"
                        />
                        <span>{t('pos.counter_sale')}</span>
                    </label>

                    {((!customer.customer_id && (customer.customer_name?.trim() || customer.customer_phone?.trim())) || (customer.customer_id && isAdmin)) && (
                        <label className="inline-flex items-center gap-1.5 text-slate-600 font-semibold cursor-pointer select-none">
                            <input
                                type="checkbox"
                                checked={Boolean(customer.save_to_customer_master)}
                                onChange={(e) => onChange('save_to_customer_master', e.target.checked)}
                                className="w-3.5 h-3.5 rounded text-[#024282] border-slate-300"
                            />
                            <CheckSquare className="w-3.5 h-3.5 text-slate-400" />
                            <span>{t('pos.save_customer_master')}</span>
                        </label>
                    )}
                </div>
            </div>

            {isQuickModalOpen && (
                <QuickCustomerModal
                    onClose={() => setIsQuickModalOpen(false)}
                    onCreated={(created) => handlePickCustomer(created)}
                />
            )}
        </section>
    );
};

export default CustomerDetailsSection;
