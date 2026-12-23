import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Calculator, AlertCircle, Tag, Banknote, CreditCard, Smartphone,
    Landmark, Building2, FileCheck2, CheckCircle2, Loader2, PauseCircle, Crown
} from 'lucide-react';
import { formatCurrency } from '../../utils/currencyUtils';
import api from '../../api/axios';

const PAYMENT_OPTIONS = [
    { id: 'cash', labelKey: 'pos.payment_methods.cash', icon: Banknote },
    { id: 'card', labelKey: 'pos.payment_methods.card', icon: CreditCard },
    { id: 'digital', labelKey: 'pos.payment_methods.digital', icon: Smartphone },
    { id: 'finance', labelKey: 'pos.payment_methods.finance', icon: Building2 },
    { id: 'bank_transfer', labelKey: 'pos.payment_methods.bank_transfer', icon: Landmark },
    { id: 'cheque', labelKey: 'pos.payment_methods.cheque', icon: FileCheck2 }
];

const PaymentSummaryPanel = ({
    calculation,
    currency = 'INR',
    country = 'AE',
    shop = {},
    globalDiscount,
    discountCodeState,
    paymentMethod,
    financeCompany,
    paidAmount,
    notes,
    hasItems,
    submitting,
    demoLimitReached = false,
    demoUsage = null,
    paidInputRef,
    onGlobalDiscountChange,
    onApplyDiscountCode,
    onClearDiscountCode,
    onPaymentMethodChange,
    onFinanceCompanyChange,
    onPaidAmountChange,
    onNotesChange,
    onSaveInvoice,
    onHoldBill,
    onOpenPricing
}) => {
    const { t } = useTranslation();
    const [codeInput, setCodeInput] = useState('');
    const [applyingCode, setApplyingCode] = useState(false);
    const [codeError, setCodeError] = useState('');

    const decimals = currency === 'KWD' ? 3 : 2;
    const step = currency === 'KWD' ? '0.001' : '0.01';
    const totals = calculation?.totals || {};
    const meta = calculation?.meta || {};
    const errors = meta?.errors || [];
    const canSave = hasItems && errors.length === 0 && !submitting && !demoLimitReached;
    const paidNum = Math.max(0, parseFloat(paidAmount || 0) || 0);
    const grandTotalNum = Number(totals.grand_total || 0);
    const changeReturn = Math.max(0, Math.round((paidNum - grandTotalNum) * Math.pow(10, decimals)) / Math.pow(10, decimals));

    const paymentList = country === 'KW'
        ? [...PAYMENT_OPTIONS.slice(0, 3), { id: 'knet', labelKey: 'pos.payment_methods.knet', icon: CreditCard }, ...PAYMENT_OPTIONS.slice(3)]
        : PAYMENT_OPTIONS;

    const handleCodeSubmit = async (e) => {
        e.preventDefault();
        if (!codeInput.trim()) return;
        setApplyingCode(true);
        setCodeError('');
        try {
            const orderSubtotal = Number(totals.gross_subtotal || 0);
            const res = await api.post('/discount-codes/validate', {
                code: codeInput.trim(),
                order_total: orderSubtotal
            });
            onApplyDiscountCode(res.data);
            setCodeInput('');
        } catch (err) {
            setCodeError(err.response?.data?.error || t('pos.errors.invalid_discount'));
        } finally {
            setApplyingCode(false);
        }
    };

    return (
        <aside className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-4 lg:sticky lg:top-20">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-[#172B4D] text-white flex items-center justify-center">
                        <Calculator className="w-4 h-4" />
                    </div>
                    <h2 className="text-sm font-black text-[#172B4D] uppercase tracking-wide">
                        {t('pos.payment_summary')}
                    </h2>
                </div>
                {country === 'IN' && meta.place_of_supply_state && (
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold">
                        POS: {meta.place_of_supply_state} ({meta.is_intra_state ? 'CGST+SGST' : 'IGST'})
                    </span>
                )}
            </div>

            {/* Blocking Validation Errors */}
            {hasItems && errors.length > 0 && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 space-y-1">
                    {errors.map((err, i) => (
                        <p key={i} className="text-xs font-bold text-red-700 flex items-start gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                            <span>{err.message}</span>
                        </p>
                    ))}
                </div>
            )}

            {/* Financial Breakdown */}
            <div className="space-y-2 text-xs">
                <div className="flex justify-between text-slate-600 font-semibold">
                    <span>{t('pos.subtotal')}</span>
                    <span className="font-bold text-slate-900 tabular-nums">
                        {formatCurrency(totals.gross_subtotal || 0, currency, true)}
                    </span>
                </div>

                {Number(totals.total_line_discount || 0) > 0 && (
                    <div className="flex justify-between text-emerald-700 font-semibold">
                        <span>{t('pos.item_discounts')}</span>
                        <span className="font-bold tabular-nums">
                            -{formatCurrency(totals.total_line_discount, currency, true)}
                        </span>
                    </div>
                )}

                {/* Global Discount Input */}
                <div className="flex items-center justify-between gap-2">
                    <label className="text-slate-600 font-semibold">{t('pos.invoice_discount')}</label>
                    <input
                        type="number"
                        min="0"
                        step={step}
                        value={globalDiscount}
                        onChange={(e) => onGlobalDiscountChange(e.target.value === '' ? '' : Math.max(0, parseFloat(e.target.value) || 0))}
                        className="w-28 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg text-end font-bold text-slate-900 outline-none focus:bg-white focus:border-[#2563EB] tabular-nums"
                    />
                </div>

                {/* Coupon / Discount Code (Gold+ plans or available) */}
                {(shop?.plan === 'gold' || shop?.plan === 'premium') && (
                    <div className="pt-1">
                        {discountCodeState?.code ? (
                            <div className="flex items-center justify-between px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 font-bold">
                                <span className="inline-flex items-center gap-1">
                                    <Tag className="w-3 h-3" /> {discountCodeState.code} (-{formatCurrency(discountCodeState.discount_amount || 0, currency, true)})
                                </span>
                                <button
                                    type="button"
                                    onClick={onClearDiscountCode}
                                    className="text-[11px] underline hover:text-red-700"
                                >
                                    Remove
                                </button>
                            </div>
                        ) : (
                            <form onSubmit={handleCodeSubmit} className="flex gap-1.5">
                                <input
                                    type="text"
                                    value={codeInput}
                                    onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                                    placeholder={t('pos.discount_code')}
                                    className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono font-bold uppercase outline-none focus:bg-white focus:border-[#024282]"
                                />
                                <button
                                    type="submit"
                                    disabled={applyingCode || !codeInput.trim()}
                                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-40"
                                >
                                    {applyingCode ? '...' : t('pos.apply')}
                                </button>
                            </form>
                        )}
                        {codeError && <p className="text-[11px] text-red-600 font-semibold mt-1">{codeError}</p>}
                    </div>
                )}

                <div className="border-t border-slate-100 pt-2 space-y-1.5">
                    <div className="flex justify-between text-slate-600 font-semibold">
                        <span>{t('pos.taxable_value')}</span>
                        <span className="font-bold text-slate-900 tabular-nums">
                            {formatCurrency(totals.taxable_total || 0, currency, true)}
                        </span>
                    </div>

                    {country === 'IN' && meta.is_tax_active && (
                        <>
                            {meta.is_intra_state ? (
                                <>
                                    <div className="flex justify-between text-slate-600">
                                        <span>{t('pos.cgst')}</span>
                                        <span className="font-bold text-[#172B4D] tabular-nums">
                                            {formatCurrency(totals.cgst_total || 0, currency, true)}
                                        </span>
                                    </div>
                                    <div className="flex justify-between text-slate-600">
                                        <span>{t('pos.sgst')}</span>
                                        <span className="font-bold text-[#172B4D] tabular-nums">
                                            {formatCurrency(totals.sgst_total || 0, currency, true)}
                                        </span>
                                    </div>
                                </>
                            ) : (
                                <div className="flex justify-between text-slate-600">
                                    <span>{t('pos.igst')}</span>
                                    <span className="font-bold text-[#172B4D] tabular-nums">
                                        {formatCurrency(totals.igst_total || 0, currency, true)}
                                    </span>
                                </div>
                            )}
                            <div className="flex justify-between text-slate-700 font-semibold">
                                <span>{t('pos.total_gst')}</span>
                                <span className="font-black text-[#172B4D] tabular-nums">
                                    {formatCurrency(totals.tax_total || 0, currency, true)}
                                </span>
                            </div>
                        </>
                    )}

                    {country === 'AE' && meta.is_tax_active && (
                        <div className="flex justify-between text-slate-600">
                            <span>{t('pos.vat')}</span>
                            <span className="font-bold text-[#172B4D] tabular-nums">
                                {formatCurrency(totals.tax_total || 0, currency, true)}
                            </span>
                        </div>
                    )}

                    {Number(totals.round_off || 0) !== 0 && (
                        <div className="flex justify-between text-slate-600">
                            <span>{t('pos.round_off')}</span>
                            <span className="font-bold text-slate-800 tabular-nums">
                                {Number(totals.round_off) > 0 ? '+' : ''}{Number(totals.round_off).toFixed(decimals)}
                            </span>
                        </div>
                    )}
                </div>

                {/* Grand Total Banner */}
                <div className="bg-[#172B4D] text-white rounded-xl p-3 flex items-center justify-between shadow-xs">
                    <span className="text-xs font-black uppercase tracking-wider">{t('pos.grand_total')}</span>
                    <span className="text-xl font-black tabular-nums">
                        {formatCurrency(totals.grand_total || 0, currency, true)}
                    </span>
                </div>
            </div>

            {/* Payment Method Grid */}
            <div className="space-y-2">
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Payment Method
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                    {paymentList.map((pm) => {
                        const Icon = pm.icon;
                        const active = paymentMethod === pm.id;
                        return (
                            <button
                                key={pm.id}
                                type="button"
                                onClick={() => onPaymentMethodChange(pm.id)}
                                className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border text-[11px] font-bold transition-all ${active ? 'bg-blue-50 border-[#024282] text-[#024282]' : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'}`}
                            >
                                <Icon className="w-3.5 h-3.5" />
                                <span className="truncate max-w-full">{t(pm.labelKey)}</span>
                            </button>
                        );
                    })}
                </div>

                {paymentMethod === 'finance' && (
                    <div className="pt-1">
                        <label className="block text-[11px] font-bold text-violet-700 mb-1">
                            {t('pos.finance_company')}
                        </label>
                        <input
                            type="text"
                            value={financeCompany}
                            onChange={(e) => onFinanceCompanyChange(e.target.value)}
                            placeholder="e.g. Bajaj Finserv, HDFC..."
                            className="w-full px-3 py-1.5 bg-violet-50 border border-violet-200 rounded-xl text-xs font-bold text-slate-900 outline-none focus:border-violet-500"
                        />
                    </div>
                )}
            </div>

            {/* Paid Amount & Due */}
            <div className="space-y-2">
                <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        {t('pos.paid_amount')}
                    </label>
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            onClick={() => onPaidAmountChange(String(Number(totals.grand_total || 0).toFixed(decimals)))}
                            className="px-2 py-0.5 rounded bg-blue-50 text-[#024282] text-[10px] font-bold hover:bg-blue-100"
                        >
                            {t('pos.full_pay')}
                        </button>
                        <button
                            type="button"
                            onClick={() => onPaidAmountChange('0')}
                            className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold hover:bg-slate-200"
                        >
                            {t('pos.credit_bill')}
                        </button>
                    </div>
                </div>
                <input
                    ref={paidInputRef}
                    type="number"
                    min="0"
                    step={step}
                    value={paidAmount}
                    onChange={(e) => onPaidAmountChange(e.target.value)}
                    placeholder={Number(totals.grand_total || 0).toFixed(decimals)}
                    className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-200 rounded-xl text-end text-sm font-black text-slate-900 outline-none focus:bg-white focus:border-[#024282] tabular-nums"
                />
                <div className="space-y-1 text-xs font-bold">
                    <div className="flex justify-between">
                        <span className="text-slate-500">{t('pos.balance_due')}</span>
                        <span className={Number(totals.due_amount || 0) > 0 ? 'text-red-600 tabular-nums' : 'text-emerald-600 tabular-nums'}>
                            {formatCurrency(totals.due_amount || 0, currency, true)}
                        </span>
                    </div>
                    {changeReturn > 0 && (
                        <div className="flex justify-between">
                            <span className="text-slate-500">{t('pos.change_return')}</span>
                            <span className="text-[#16865D] tabular-nums">
                                {formatCurrency(changeReturn, currency, true)}
                            </span>
                        </div>
                    )}
                </div>
            </div>

            {/* Optional Note */}
            <div>
                <input
                    type="text"
                    value={notes}
                    onChange={(e) => onNotesChange(e.target.value)}
                    placeholder="Invoice note (optional)..."
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 outline-none focus:bg-white focus:border-[#024282]"
                />
            </div>

            {/* Primary Action Buttons */}
            <div className="space-y-2 pt-1">
                {demoLimitReached && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                        <p className="text-xs font-black text-rose-800">
                            Demo Invoice Limit Reached ({demoUsage?.used || 10}/{demoUsage?.limit || 10})
                        </p>
                        <p className="text-[11px] font-semibold text-rose-700 leading-snug">
                            You have reached the 10-invoice lifetime limit for Demo Mode. Existing invoices remain viewable; create a store account to continue billing.
                        </p>
                        {onOpenPricing && (
                            <button
                                type="button"
                                onClick={onOpenPricing}
                                className="w-full py-2 px-3 rounded-lg bg-slate-900 text-white text-xs font-black hover:bg-slate-800 flex items-center justify-center gap-1.5"
                            >
                                <Crown className="w-3.5 h-3.5 text-amber-300" />
                                <span>Upgrade to Premium</span>
                            </button>
                        )}
                    </div>
                )}
                <button
                    type="button"
                    disabled={!canSave}
                    onClick={onSaveInvoice}
                    className="w-full py-3 px-4 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-black shadow-md shadow-blue-600/20 transition-all flex items-center justify-center gap-2"
                >
                    {submitting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                        <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>{demoLimitReached ? 'Demo Limit Reached (10/10)' : t('pos.complete_transaction')}</span>
                </button>

                <button
                    type="button"
                    disabled={!hasItems || submitting}
                    onClick={onHoldBill}
                    className="w-full py-2 px-4 rounded-xl bg-amber-50 hover:bg-amber-100 disabled:opacity-40 text-amber-800 border border-amber-200 text-xs font-bold transition-all flex items-center justify-center gap-1.5"
                >
                    <PauseCircle className="w-3.5 h-3.5" />
                    <span>{t('pos.hold_bill')} (F7)</span>
                </button>
            </div>
        </aside>
    );
};

export default PaymentSummaryPanel;
