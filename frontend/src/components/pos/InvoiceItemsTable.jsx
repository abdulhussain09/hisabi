import { useTranslation } from 'react-i18next';
import { Trash2, Plus, Minus, AlertTriangle, Lock, Receipt } from 'lucide-react';
import { formatCurrency } from '../../utils/currencyUtils';

const GST_RATE_OPTIONS = [
    { label: '0%', value: 0 },
    { label: '5%', value: 0.05 },
    { label: '12%', value: 0.12 },
    { label: '18%', value: 0.18 },
    { label: '28%', value: 0.28 }
];

const InvoiceItemsTable = ({
    items = [],
    calcItems = [],
    meta = {},
    shop = {},
    currency = 'INR',
    isAdmin = false,
    onUpdateItem,
    onRemoveItem
}) => {
    const { t } = useTranslation();
    const country = (shop?.country || 'AE').toUpperCase();
    const decimals = currency === 'KWD' ? 3 : 2;
    const step = currency === 'KWD' ? '0.001' : '0.01';
    const isIndia = country === 'IN';
    const isUAE = country === 'AE';
    const isKuwait = country === 'KW';
    const isTaxActive = (isIndia && shop?.gst_enabled !== false) || (isUAE && shop?.vat_enabled !== false);
    const isIntraState = meta?.is_intra_state !== false;

    const rateColLabel = isIndia ? t('pos.rate_incl_gst') : t('pos.rate');
    const taxRateColLabel = isIndia ? t('pos.gst_rate') : t('pos.vat_rate');
    const taxAmountColLabel = isIndia ? t('pos.gst_amount') : t('pos.vat_amount');

    return (
        <section className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80">
                <div className="flex items-center gap-2">
                    <Receipt className="w-4 h-4 text-[#172B4D]" />
                    <h2 className="text-sm font-black text-[#172B4D] uppercase tracking-wide">
                        {t('pos.invoice_items')}
                    </h2>
                    <span className="px-2 py-0.5 rounded-full bg-[#172B4D]/10 text-[#172B4D] text-[11px] font-black">
                        {items.length}
                    </span>
                </div>
                {isIndia && isTaxActive && (
                    <span className="text-[11px] font-semibold text-slate-500">
                        Billing rate is GST-Inclusive · Taxable amount &amp; GST extracted per line
                    </span>
                )}
            </div>

            {items.length === 0 ? (
                <div className="px-6 py-14 text-center text-slate-400">
                    <Receipt className="w-9 h-9 mx-auto mb-2 opacity-30" />
                    <p className="text-sm font-bold text-slate-500">{t('pos.empty_cart')}</p>
                    <p className="text-xs mt-1">{t('pos.empty_items')}</p>
                </div>
            ) : (
                <div className="overflow-x-auto">
                    <table className={`w-full text-xs border-collapse ${isKuwait ? 'min-w-[720px]' : 'min-w-[980px]'}`}>
                        <thead className="bg-[#172B4D] text-white uppercase text-[10px] font-black tracking-wider">
                            <tr>
                                <th className="py-2.5 px-2 text-center w-8">#</th>
                                <th className="py-2.5 px-2.5 text-start">{t('pos.item_name')}</th>
                                <th className="py-2.5 px-2 text-start w-20">{t('pos.sku')}</th>
                                <th className="py-2.5 px-2 text-center w-24">{t('pos.qty')}</th>
                                <th className="py-2.5 px-2 text-center w-14">{t('pos.unit')}</th>
                                <th className="py-2.5 px-2 text-end w-28">{rateColLabel}</th>
                                {!isKuwait && (
                                    <th className="py-2.5 px-2 text-end w-28">{t('pos.taxable_amount')}</th>
                                )}
                                <th className="py-2.5 px-2 text-end w-20">{t('common.discount')}</th>
                                {!isKuwait && (
                                    <>
                                        <th className="py-2.5 px-2 text-center w-16">{taxRateColLabel}</th>
                                        <th className="py-2.5 px-2 text-end w-32">{taxAmountColLabel}</th>
                                    </>
                                )}
                                <th className="py-2.5 px-2.5 text-end w-28">{t('pos.amount')}</th>
                                <th className="py-2.5 px-2 text-center w-10"></th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {items.map((item, idx) => {
                                const calc = calcItems[idx] || {};
                                const taxRateValue = item.tax_rate;
                                const missingTaxConfig = isTaxActive && (item.tax_category || 'standard') === 'standard' && (
                                    taxRateValue === null || taxRateValue === undefined || taxRateValue === ''
                                    || (!isIndia && !item.is_rate_overridden && !item.tax_pricing_mode && !shop?.default_tax_pricing_mode)
                                );
                                const ratePctLabel = item.tax_category === 'exempt'
                                    ? 'Exempt'
                                    : item.tax_category === 'zero_rated'
                                        ? '0%'
                                        : taxRateValue !== null && taxRateValue !== undefined && taxRateValue !== ''
                                            ? `${Math.round(Number(taxRateValue) * 10000) / 100}%`
                                            : '?%';
                                const maxQty = !item.is_bundle && item.available_stock !== null && item.available_stock !== undefined
                                    ? item.available_stock
                                    : null;

                                return (
                                    <tr key={item.line_id} className={`transition-colors ${missingTaxConfig ? 'bg-amber-50/60' : 'hover:bg-slate-50/80'}`}>
                                        <td className="py-2 px-2 text-center font-bold text-slate-400">{idx + 1}</td>

                                        {/* Product Name */}
                                        <td className="py-2 px-2.5 min-w-[155px]">
                                            {item.is_custom_item ? (
                                                <input
                                                    type="text"
                                                    value={item.item_name}
                                                    onChange={(e) => onUpdateItem(idx, { item_name: e.target.value })}
                                                    className="w-full px-2 py-1 bg-white border border-slate-200 rounded-lg font-bold text-slate-900 outline-none focus:border-[#2563EB]"
                                                />
                                            ) : (
                                                <p className="font-bold text-slate-900 leading-tight">{item.item_name}</p>
                                            )}
                                            <div className="flex flex-wrap items-center gap-1 mt-1">
                                                {item.hsn_sac && (
                                                    <span className="font-mono text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded">
                                                        HSN: {item.hsn_sac}
                                                    </span>
                                                )}
                                                {item.is_rate_overridden && (
                                                    <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-blue-50 text-[#2563EB] border border-blue-200">
                                                        Overridden
                                                    </span>
                                                )}
                                                {missingTaxConfig && (
                                                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-100 text-amber-800">
                                                        <AlertTriangle className="w-2.5 h-2.5" /> {t('pos.needs_tax_config')}
                                                    </span>
                                                )}
                                            </div>
                                        </td>

                                        {/* SKU */}
                                        <td className="py-2 px-2 font-mono text-[11px] text-slate-500">
                                            {item.sku || '—'}
                                        </td>

                                        {/* Qty */}
                                        <td className="py-2 px-2">
                                            <div className="flex items-center justify-center gap-1">
                                                <button
                                                    type="button"
                                                    onClick={() => onUpdateItem(idx, { quantity: Math.max(1, Number(item.quantity || 1) - 1) })}
                                                    className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center"
                                                >
                                                    <Minus className="w-3 h-3" />
                                                </button>
                                                <input
                                                    type="number"
                                                    min="1"
                                                    max={maxQty ?? undefined}
                                                    value={item.quantity}
                                                    onChange={(e) => {
                                                        const parsed = parseInt(e.target.value, 10);
                                                        const safe = Number.isNaN(parsed) || parsed < 1 ? 1 : (maxQty !== null ? Math.min(parsed, maxQty) : parsed);
                                                        onUpdateItem(idx, { quantity: safe });
                                                    }}
                                                    className="w-11 py-1 text-center font-black text-slate-900 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:bg-white focus:border-[#2563EB] tabular-nums"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const nextQty = Number(item.quantity || 1) + 1;
                                                        if (maxQty !== null && nextQty > maxQty) return;
                                                        onUpdateItem(idx, { quantity: nextQty });
                                                    }}
                                                    disabled={maxQty !== null && Number(item.quantity || 1) >= maxQty}
                                                    className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 flex items-center justify-center"
                                                >
                                                    <Plus className="w-3 h-3" />
                                                </button>
                                            </div>
                                        </td>

                                        {/* Unit */}
                                        <td className="py-2 px-2 text-center font-semibold text-slate-600">
                                            {item.unit || 'PCS'}
                                        </td>

                                        {/* Rate (Incl. GST) */}
                                        <td className="py-2 px-2 text-end">
                                            {isAdmin ? (
                                                <input
                                                    type="number"
                                                    step={step}
                                                    min="0"
                                                    value={item.unit_price}
                                                    onChange={(e) => {
                                                        const raw = e.target.value;
                                                        const num = raw === '' ? 0 : Math.max(0, parseFloat(raw) || 0);
                                                        const hasCatalog = !item.is_custom_item && item.catalog_price !== null && item.catalog_price !== undefined;
                                                        const overridden = hasCatalog && Math.abs(num - Number(item.catalog_price)) > 0.0001;
                                                        onUpdateItem(idx, {
                                                            unit_price: raw === '' ? '' : num,
                                                            entered_unit_price: num,
                                                            is_rate_overridden: overridden,
                                                            tax_pricing_mode: isIndia || overridden
                                                                ? 'inclusive'
                                                                : (item.catalog_tax_pricing_mode ?? item.tax_pricing_mode ?? shop?.default_tax_pricing_mode ?? null)
                                                        });
                                                    }}
                                                    className={`w-24 px-2 py-1 text-end font-bold rounded-lg border outline-none tabular-nums ${item.is_rate_overridden ? 'bg-blue-50/70 border-blue-300 text-[#2563EB]' : 'bg-slate-50 border-slate-200 text-slate-900 focus:bg-white focus:border-[#2563EB]'}`}
                                                />
                                            ) : (
                                                <span
                                                    className="inline-flex items-center justify-end gap-1 font-bold text-slate-800 tabular-nums"
                                                    title="Admin role required to override rates"
                                                >
                                                    <Lock className="w-3 h-3 text-slate-400" />
                                                    {Number(item.unit_price || 0).toFixed(decimals)}
                                                </span>
                                            )}
                                        </td>

                                        {/* Taxable Amount */}
                                        {!isKuwait && (
                                            <td className="py-2 px-2 text-end font-semibold text-slate-700 tabular-nums">
                                                {formatCurrency(calc.taxable_amount || 0, currency, true)}
                                            </td>
                                        )}

                                        {/* Line Discount */}
                                        <td className="py-2 px-2 text-end">
                                            <input
                                                type="number"
                                                step={step}
                                                min="0"
                                                value={item.discount}
                                                onChange={(e) => onUpdateItem(idx, { discount: e.target.value === '' ? '' : Math.max(0, parseFloat(e.target.value) || 0) })}
                                                className="w-18 px-2 py-1 text-end font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:bg-white focus:border-[#2563EB] tabular-nums"
                                            />
                                        </td>

                                        {/* GST / VAT Rate & GST / VAT Amount */}
                                        {!isKuwait && (
                                            <>
                                                <td className="py-2 px-2 text-center">
                                                    {(item.is_custom_item || (taxRateValue === null || taxRateValue === undefined || taxRateValue === '')) && isAdmin ? (
                                                        <select
                                                            value={taxRateValue === null || taxRateValue === undefined ? '' : String(Number(taxRateValue))}
                                                            onChange={(e) => {
                                                                const val = e.target.value;
                                                                onUpdateItem(idx, {
                                                                    tax_rate: val === '' ? null : parseFloat(val),
                                                                    tax_pricing_mode: isIndia || item.is_rate_overridden
                                                                        ? 'inclusive'
                                                                        : (item.tax_pricing_mode || shop?.default_tax_pricing_mode || 'inclusive')
                                                                });
                                                            }}
                                                            className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[11px] font-bold text-slate-800"
                                                        >
                                                            <option value="">Rate?</option>
                                                            {GST_RATE_OPTIONS.map((opt) => (
                                                                <option key={opt.value} value={String(opt.value)}>{opt.label}</option>
                                                            ))}
                                                        </select>
                                                    ) : (
                                                        <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-[11px] font-bold text-slate-700">
                                                            {ratePctLabel}
                                                        </span>
                                                    )}
                                                </td>

                                                <td className="py-2 px-2 text-end">
                                                    <div className="font-bold text-[#172B4D] tabular-nums">
                                                        {formatCurrency(calc.tax_amount || 0, currency, true)}
                                                    </div>
                                                    {isIndia && isTaxActive && Number(calc.tax_amount || 0) > 0 && (
                                                        <div className="text-[9.5px] font-medium text-slate-400 tabular-nums whitespace-nowrap">
                                                            {isIntraState
                                                                ? `C: ${Number(calc.cgst_amount || 0).toFixed(decimals)} · S: ${Number(calc.sgst_amount || 0).toFixed(decimals)}`
                                                                : `IGST: ${Number(calc.igst_amount || 0).toFixed(decimals)}`}
                                                        </div>
                                                    )}
                                                </td>
                                            </>
                                        )}

                                        {/* Total */}
                                        <td className="py-2 px-2.5 text-end font-black text-slate-900 tabular-nums">
                                            {formatCurrency(calc.line_total || 0, currency, true)}
                                        </td>

                                        {/* Action */}
                                        <td className="py-2 px-2 text-center">
                                            <button
                                                type="button"
                                                onClick={() => onRemoveItem(idx)}
                                                className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-all"
                                                title={t('common.delete')}
                                            >
                                                <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
};

export default InvoiceItemsTable;
