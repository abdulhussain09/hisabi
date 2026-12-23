import { useState, useEffect, useCallback, useMemo } from 'react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { useTranslation } from 'react-i18next';
import { formatCurrency as formatMoney, getCurrencyDecimals } from '../utils/currencyUtils';
import PricingModal from '../components/PricingModal';
import {
    BarChart3,
    LineChart as LineChartIcon,
    TrendingUp,
    DollarSign,
    ShoppingCart,
    AlertCircle,
    Download,
    Calendar,
    Wallet,
    PieChart,
    Clock,
    UserCheck,
    Lock,
    Sparkles,
    Receipt,
    RotateCcw
} from 'lucide-react';
import {
    LineChart,
    Line,
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    Legend
} from 'recharts';

const pad2 = (n) => String(n).padStart(2, '0');

const toLocalYmd = (dateObj = new Date()) => (
    `${dateObj.getFullYear()}-${pad2(dateObj.getMonth() + 1)}-${pad2(dateObj.getDate())}`
);

const shiftLocalDays = (days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return toLocalYmd(d);
};

const startOfLocalMonthYmd = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-01`;
};

const parseLocalYmd = (ymdStr) => {
    if (!ymdStr || typeof ymdStr !== 'string') return null;
    const parts = ymdStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
    const [y, m, day] = parts;
    return new Date(y, m - 1, day);
};

const formatYmdLabel = (ymdStr, locale, options) => {
    const parsed = parseLocalYmd(ymdStr);
    if (!parsed) return ymdStr || '';
    return parsed.toLocaleDateString(locale, options);
};

const getTimezoneParams = () => {
    let timeZone = '';
    try {
        timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
        timeZone = '';
    }
    return {
        timeZone,
        tzOffset: new Date().getTimezoneOffset()
    };
};

const hasRowActivity = (row) => {
    if (!row || typeof row !== 'object') return false;
    if (typeof row.hasActivity === 'boolean') return row.hasActivity;
    return Boolean(
        Number(row.grossSales || 0) !== 0 ||
        Number(row.revenue || 0) !== 0 ||
        Number(row.refunds || 0) !== 0 ||
        Number(row.legacyRefunds || 0) !== 0 ||
        Number(row.expense || 0) !== 0 ||
        Number(row.cogs || 0) !== 0 ||
        Number(row.netProfit ?? row.profit ?? 0) !== 0 ||
        Number(row.invoiceCount || 0) > 0 ||
        Number(row.creditNoteCount || 0) > 0 ||
        Number(row.legacyReturnCount || 0) > 0 ||
        Number(row.expenseCount || 0) > 0
    );
};

const INITIAL_STATS = {
    grossSales: 0,
    creditNoteRefunds: 0,
    legacyReturnRefunds: 0,
    totalSales: 0,
    grossRevenue: 0,
    creditNoteRevenueReversal: 0,
    totalRevenue: 0,
    grossCost: 0,
    returnedCost: 0,
    totalCost: 0,
    grossProfit: 0,
    grossMargin: 0,
    totalExpenses: 0,
    netProfit: 0,
    profitMargin: 0,
    totalDue: 0,
    invoiceCount: 0,
    creditNoteCount: 0,
    legacyReturnCount: 0,
    totalDueCollected: 0,
    totalPendingDues: 0,
    dueCollectedToday: 0,
    dueCollectedWeek: 0
};

const Reports = () => {
    const { user } = useAuth();
    const { t, i18n } = useTranslation();
    const isRTL = i18n.language === 'ar';
    const dateLocale = isRTL ? 'ar-SA' : 'en-US';

    const [stats, setStats] = useState(INITIAL_STATS);
    const [trendData, setTrendData] = useState([]);
    const [summary, setSummary] = useState({
        bestCategory: null,
        totalOrders: 0,
        creditNoteCount: 0,
        avgOrderValue: 0,
        lowStock: 0
    });
    const [dateRange, setDateRange] = useState(() => ({
        startDate: shiftLocalDays(-6),
        endDate: toLocalYmd()
    }));
    const [loading, setLoading] = useState(true);
    const [fetchError, setFetchError] = useState(null);
    const [advancedData, setAdvancedData] = useState(null);
    const [taxSummary, setTaxSummary] = useState(null);
    const [isPricingModalOpen, setIsPricingModalOpen] = useState(false);

    const isDemo = Boolean(user?.shop?.is_demo || user?.is_demo);
    const isGoldOrAbove = ['gold', 'premium'].includes(user?.shop?.plan);
    const canViewAnalytics = isGoldOrAbove || isDemo;
    const canExportReports = isGoldOrAbove && !isDemo;

    const currency = user?.shop?.currency || taxSummary?.currency || 'AED';
    const currencyDecimals = getCurrencyDecimals(currency);

    const fmt = useCallback((val) => {
        const num = Number(val || 0);
        const safeNum = Math.abs(num) < (0.5 / Math.pow(10, currencyDecimals)) ? 0 : num;
        const fixed = formatMoney(safeNum, currency, false);
        const parsed = Number(fixed);
        if (!Number.isFinite(parsed)) return fixed;
        return parsed.toLocaleString('en-US', {
            minimumFractionDigits: currencyDecimals,
            maximumFractionDigits: currencyDecimals
        });
    }, [currency, currencyDecimals]);

    const fmtDeduction = useCallback((val) => {
        const num = Number(val || 0);
        if (Math.abs(num) < (0.5 / Math.pow(10, currencyDecimals))) {
            return fmt(0);
        }
        return num > 0 ? `-${fmt(num)}` : fmt(Math.abs(num));
    }, [currencyDecimals, fmt]);

    const fmtCompactAxis = useCallback((val) => {
        const num = Number(val || 0);
        if (Math.abs(num) >= 1000) return `${(num / 1000).toFixed(1)}k`;
        return num.toFixed(Math.abs(num) > 0 && Math.abs(num) < 10 ? currencyDecimals : 0);
    }, [currencyDecimals]);

    const fetchData = useCallback(async () => {
        setLoading(true);
        setFetchError(null);
        try {
            const { startDate, endDate } = dateRange;
            const { timeZone, tzOffset } = getTimezoneParams();
            const qs = new URLSearchParams({
                startDate,
                endDate,
                tzOffset: String(tzOffset),
                ...(timeZone ? { timeZone } : {})
            }).toString();

            const results = await Promise.allSettled([
                api.get(`/reports/profit?${qs}`),
                api.get(`/reports/trend?${qs}`),
                api.get(`/reports/daily?${qs}`),
                api.get('/due-payments/stats'),
                canViewAnalytics ? api.get(`/reports/advanced?${qs}`) : Promise.resolve({ data: null }),
                canViewAnalytics ? api.get(`/reports/tax-summary?${qs}`) : Promise.resolve({ data: null })
            ]);

            const profitRes = results[0].status === 'fulfilled' ? results[0].value : null;
            const trendRes = results[1].status === 'fulfilled' ? results[1].value : null;
            const salesRes = results[2].status === 'fulfilled' ? results[2].value : null;
            const dueStatsRes = results[3].status === 'fulfilled' ? results[3].value : null;
            const advancedRes = results[4].status === 'fulfilled' ? results[4].value : null;
            const taxSummaryRes = results[5].status === 'fulfilled' ? results[5].value : null;

            if (!profitRes && !trendRes) {
                setFetchError(t('common.error'));
            }

            const p = profitRes?.data || {};
            const s = salesRes?.data || {};
            const dueStats = dueStatsRes?.data || {};

            setAdvancedData(advancedRes?.data || null);
            setTaxSummary(taxSummaryRes?.data || null);

            const totalOrders = p.invoiceCount ?? s.invoiceCount ?? 0;
            const netSales = p.netSales ?? s.totalSales ?? 0;
            const netRevenue = p.totalRevenue ?? 0;
            const netCogs = p.totalCost ?? 0;
            const grossProfit = p.grossProfit ?? (netRevenue - netCogs);
            const grossMargin = p.grossMargin ?? (netRevenue > 0 ? Number(((grossProfit / netRevenue) * 100).toFixed(2)) : 0);

            setStats({
                grossSales: p.grossSales ?? s.grossSales ?? netSales,
                creditNoteRefunds: p.creditNoteRefunds ?? s.totalRefunds ?? 0,
                legacyReturnRefunds: p.legacyReturnRefunds ?? s.legacyReturnRefunds ?? 0,
                totalSales: netSales,
                grossRevenue: p.grossRevenue ?? netRevenue,
                creditNoteRevenueReversal: p.creditNoteRevenueReversal ?? 0,
                totalRevenue: netRevenue,
                grossCost: p.grossCost ?? netCogs,
                returnedCost: p.returnedCost ?? 0,
                totalCost: netCogs,
                grossProfit,
                grossMargin,
                totalExpenses: p.totalExpenses || 0,
                netProfit: p.totalProfit ?? (grossProfit - (p.totalExpenses || 0)),
                profitMargin: p.margin || 0,
                totalDue: p.totalDue || 0,
                invoiceCount: totalOrders,
                creditNoteCount: p.creditNoteCount ?? s.creditNoteCount ?? 0,
                legacyReturnCount: p.legacyReturnCount ?? s.legacyReturnCount ?? 0,
                totalDueCollected: dueStats.totalCollected || 0,
                totalPendingDues: dueStats.totalPending || 0,
                dueCollectedToday: dueStats.dueToday || 0,
                dueCollectedWeek: dueStats.dueWeek || 0
            });

            const rawTrend = Array.isArray(trendRes?.data) ? trendRes.data : [];
            const normalizedTrend = rawTrend.map((row) => {
                const revenue = Number(row.revenue || 0);
                const cogs = Number(row.cogs || 0);
                const expense = Number(row.expense || 0);
                const netProfit = row.netProfit !== undefined
                    ? Number(row.netProfit)
                    : (row.profit !== undefined ? Number(row.profit) : (revenue - cogs - expense));
                return {
                    ...row,
                    grossSales: row.grossSales !== undefined ? Number(row.grossSales) : revenue,
                    refunds: Number(row.refunds || 0),
                    legacyRefunds: Number(row.legacyRefunds || 0),
                    revenue,
                    cogs,
                    expense,
                    netProfit,
                    hasActivity: hasRowActivity(row)
                };
            });
            setTrendData(normalizedTrend);

            setSummary({
                bestCategory: p.bestCategory || advancedRes?.data?.salesByCategory?.[0]?.name || null,
                totalOrders,
                creditNoteCount: p.creditNoteCount ?? 0,
                avgOrderValue: totalOrders > 0 ? (netSales / totalOrders) : 0,
                lowStock: p.lowStockCount ?? s.lowStockCount ?? 0
            });
        } catch (error) {
            console.error('Failed to fetch report data', error);
            setFetchError(t('common.error'));
        } finally {
            setLoading(false);
        }
    }, [dateRange, canViewAnalytics, t]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const handleDateChange = (e) => {
        const { name, value } = e.target;
        if (!value) return;
        setDateRange((prev) => {
            if (name === 'startDate') {
                return { startDate: value, endDate: value > prev.endDate ? value : prev.endDate };
            }
            return { startDate: value < prev.startDate ? value : prev.startDate, endDate: value };
        });
    };

    const applyPreset = (preset) => {
        const today = toLocalYmd();
        if (preset === 'today') setDateRange({ startDate: today, endDate: today });
        else if (preset === '7d') setDateRange({ startDate: shiftLocalDays(-6), endDate: today });
        else if (preset === '30d') setDateRange({ startDate: shiftLocalDays(-29), endDate: today });
        else if (preset === 'month') setDateRange({ startDate: startOfLocalMonthYmd(), endDate: today });
    };

    const activePreset = useMemo(() => {
        const today = toLocalYmd();
        if (dateRange.startDate === today && dateRange.endDate === today) return 'today';
        if (dateRange.startDate === shiftLocalDays(-6) && dateRange.endDate === today) return '7d';
        if (dateRange.startDate === shiftLocalDays(-29) && dateRange.endDate === today) return '30d';
        if (dateRange.startDate === startOfLocalMonthYmd() && dateRange.endDate === today) return 'month';
        return null;
    }, [dateRange]);

    const exportData = async (format = 'csv') => {
        if (!canExportReports) {
            setIsPricingModalOpen(true);
            return;
        }
        try {
            const { startDate, endDate } = dateRange;
            const response = await api.get(`/export/sales-${format}?startDate=${startDate}&endDate=${endDate}`, {
                responseType: 'blob'
            });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `sales_report_${startDate}_to_${endDate}.${format}`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch (error) {
            console.error(`Export ${format} failed`, error);
        }
    };

    const exportTaxCSV = async () => {
        if (!canExportReports) {
            setIsPricingModalOpen(true);
            return;
        }
        try {
            const { startDate, endDate } = dateRange;
            const response = await api.get(`/export/tax-summary-csv?startDate=${startDate}&endDate=${endDate}`, {
                responseType: 'blob'
            });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `tax_register_${startDate}_to_${endDate}.csv`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch (error) {
            console.error('Export tax CSV failed', error);
        }
    };

    const activeLogRows = useMemo(
        () => [...trendData].filter(hasRowActivity).reverse(),
        [trendData]
    );

    const hasAnyActivity = activeLogRows.length > 0;

    // Respect Kuwait / region-aware visibility: hide completely when no tax regime AND no historical tax activity
    const showTaxSummary = canViewAnalytics && Boolean(taxSummary?.should_display_tax_summary);
    const hasGstTaxMode = Boolean(
        taxSummary && (
            taxSummary.tax_mode === 'GST' ||
            (taxSummary.historical_tax_modes || []).includes('GST') ||
            Number(taxSummary.sales?.cgst_total || 0) > 0 ||
            Number(taxSummary.sales?.sgst_total || 0) > 0 ||
            Number(taxSummary.sales?.igst_total || 0) > 0 ||
            Number(taxSummary.credit_notes?.cgst_total || 0) > 0 ||
            Number(taxSummary.credit_notes?.sgst_total || 0) > 0 ||
            Number(taxSummary.credit_notes?.igst_total || 0) > 0
        )
    );

    const categoryStats = useMemo(() => {
        const list = advancedData?.salesByCategory || [];
        const maxRev = Math.max(1, ...list.map((c) => Number(c.revenue || 0)));
        return { list, maxRev };
    }, [advancedData]);

    const hourBars = useMemo(() => {
        const raw = advancedData?.salesByHour || [];
        const activeHours = raw.filter((h) => h.count > 0).map((h) => h.hour);
        const minHour = activeHours.length > 0 ? Math.min(9, ...activeHours) : 9;
        const maxHour = activeHours.length > 0 ? Math.max(20, ...activeHours) : 20;
        const byHour = new Map(raw.map((h) => [h.hour, h]));
        const bars = [];
        for (let hr = minHour; hr <= maxHour; hr += 1) {
            const entry = byHour.get(hr) || { hour: hr, count: 0, revenue: 0 };
            bars.push(entry);
        }
        const maxCount = Math.max(1, ...bars.map((b) => b.count));
        return { bars, maxCount };
    }, [advancedData]);

    const kpiCards = [
        {
            label: t('reports.net_sales'),
            value: stats.totalSales,
            icon: ShoppingCart,
            color: 'text-blue-600',
            bg: 'bg-blue-50',
            sub: stats.creditNoteRefunds > 0
                ? `${t('reports.gross_sales')}: ${fmt(stats.grossSales)}`
                : `${stats.invoiceCount} ${t('reports.total_orders').toLowerCase()}`
        },
        {
            label: t('reports.net_revenue'),
            value: stats.totalRevenue,
            icon: DollarSign,
            color: 'text-teal-600',
            bg: 'bg-teal-50',
            sub: `${t('reports.gross_profit')}: ${currency} ${fmt(stats.grossProfit)}`
        },
        {
            label: t('reports.net_profit'),
            value: stats.netProfit,
            icon: TrendingUp,
            color: stats.netProfit >= 0 ? 'text-emerald-600' : 'text-red-600',
            bg: stats.netProfit >= 0 ? 'bg-emerald-50' : 'bg-red-50',
            sub: t('reports.profit_formula_hint')
        },
        {
            label: t('reports.total_due'),
            value: stats.totalDue,
            icon: AlertCircle,
            color: 'text-red-600',
            bg: 'bg-red-50',
            sub: `${t('reports.pending_total')}: ${currency} ${fmt(stats.totalPendingDues)}`
        },
        {
            label: t('reports.profit_margin'),
            value: `${Number(stats.profitMargin || 0).toFixed(1)}%`,
            icon: BarChart3,
            color: 'text-indigo-600',
            bg: 'bg-indigo-50',
            noCurrency: true,
            sub: `${t('reports.gross_margin')}: ${Number(stats.grossMargin || 0).toFixed(1)}%`
        }
    ];

    return (
        <div className="max-w-7xl mx-auto space-y-8 pb-12 text-slate-900 overflow-x-hidden" dir={isRTL ? 'rtl' : 'ltr'}>
            {/* Header - matches classic Hisabi page layout */}
            <header className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-6 border-b border-slate-200">
                <div>
                    <div className="flex items-center gap-2.5">
                        <h1 className="text-3xl font-semibold tracking-tight text-slate-900">{t('reports.title')}</h1>
                        {loading && (
                            <span className="inline-block w-2 h-2 rounded-full bg-blue-600 animate-pulse" aria-hidden="true" />
                        )}
                    </div>
                    <p className="text-slate-500 mt-1">{t('reports.subtitle')}</p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                    <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-1 shadow-sm">
                        {[
                            { id: 'today', label: t('reports.today') },
                            { id: '7d', label: t('reports.last_7_days') },
                            { id: '30d', label: t('reports.last_30_days') },
                            { id: 'month', label: t('reports.this_month') }
                        ].map((preset) => (
                            <button
                                key={preset.id}
                                type="button"
                                onClick={() => applyPreset(preset.id)}
                                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                                    activePreset === preset.id
                                        ? 'bg-slate-900 text-white'
                                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                                }`}
                            >
                                {preset.label}
                            </button>
                        ))}
                    </div>

                    <div className="flex items-center bg-white border border-slate-200 rounded-lg px-3 py-1.5 shadow-sm">
                        <Calendar className="w-4 h-4 text-slate-400 me-2 shrink-0" />
                        <input
                            type="date"
                            name="startDate"
                            value={dateRange.startDate}
                            onChange={handleDateChange}
                            aria-label="Start date"
                            className="text-sm bg-transparent border-none focus:ring-0 p-0 w-32"
                        />
                        <span className="mx-2 text-slate-300">→</span>
                        <input
                            type="date"
                            name="endDate"
                            value={dateRange.endDate}
                            onChange={handleDateChange}
                            aria-label="End date"
                            className="text-sm bg-transparent border-none focus:ring-0 p-0 w-32"
                        />
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => exportData('csv')}
                            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all shadow-sm ${canExportReports
                                ? 'bg-slate-900 text-white hover:bg-slate-800'
                                : 'bg-slate-100 text-slate-400 border border-slate-200 hover:bg-slate-200'
                                }`}
                        >
                            <Download className="w-4 h-4" /> CSV
                            {!canExportReports && <Lock className="w-3 h-3 ms-1" />}
                        </button>
                        <button
                            type="button"
                            onClick={() => exportData('pdf')}
                            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all shadow-sm ${canExportReports
                                ? 'bg-white border border-slate-200 text-slate-900 hover:bg-slate-50'
                                : 'bg-slate-50 text-slate-400 border border-slate-200 hover:bg-slate-100'
                                }`}
                        >
                            <Download className="w-4 h-4" /> PDF
                            {!canExportReports && <Lock className="w-3 h-3 ms-1" />}
                        </button>
                    </div>
                </div>
            </header>

            {fetchError && (
                <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm flex items-center justify-between">
                    <span>{fetchError}</span>
                    <button
                        type="button"
                        onClick={fetchData}
                        className="px-3 py-1 rounded-lg bg-white border border-red-200 text-red-700 font-medium hover:bg-red-50"
                    >
                        Retry
                    </button>
                </div>
            )}

            {/* KPI Cards - matches classic clean white card grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                {kpiCards.map((kpi, idx) => (
                    <div key={idx} className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm hover:shadow-md transition-shadow">
                        <div className="flex justify-between items-start mb-4">
                            <div className={`p-2 rounded-lg ${kpi.bg}`}>
                                <kpi.icon className={`w-5 h-5 ${kpi.color}`} />
                            </div>
                        </div>
                        <div>
                            <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">{kpi.label}</p>
                            <h3 className="text-2xl font-bold mt-1 tracking-tight tabular-nums text-slate-900">
                                {!kpi.noCurrency && <span className="text-sm font-medium text-slate-400 me-1">{currency}</span>}
                                {typeof kpi.value === 'number' ? fmt(kpi.value) : kpi.value}
                            </h3>
                            <p className="text-[11px] text-slate-400 mt-1 truncate tabular-nums">{kpi.sub}</p>
                        </div>
                    </div>
                ))}
            </div>

            {/* Separate Legacy Return Note if present */}
            {stats.legacyReturnRefunds > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                    <div className="flex items-center gap-2 font-semibold">
                        <RotateCcw className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>{t('reports.legacy_returns')} ({stats.legacyReturnCount}): {currency} {fmt(stats.legacyReturnRefunds)}</span>
                    </div>
                    <span className="text-amber-800">{t('reports.legacy_returns_note')}</span>
                </div>
            )}

            {/* Charts Section */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
                    <div className="flex items-center justify-between mb-6">
                        <div className={isRTL ? 'text-right' : 'text-left'}>
                            <h3 className="text-lg font-semibold text-slate-900">{t('reports.sales_trend')}</h3>
                            <p className="text-sm text-slate-500">{t('reports.net_revenue_sub')}</p>
                        </div>
                        <LineChartIcon className="w-5 h-5 text-slate-400" />
                    </div>
                    <div className="h-72 w-full">
                        {!hasAnyActivity ? (
                            <div className="h-full flex flex-col items-center justify-center text-center bg-slate-50/70 rounded-xl border border-dashed border-slate-200 p-6">
                                <LineChartIcon className="w-8 h-8 text-slate-300 mb-2" />
                                <p className="text-sm font-semibold text-slate-600">{t('reports.empty_period_title')}</p>
                                <p className="text-xs text-slate-400 mt-1 max-w-xs">{t('reports.empty_period_desc')}</p>
                            </div>
                        ) : (
                            <ResponsiveContainer width="100%" height="100%">
                                <LineChart data={trendData}>
                                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                                    <XAxis
                                        dataKey="date"
                                        axisLine={false}
                                        tickLine={false}
                                        tick={{ fontSize: 12, fill: '#94a3b8' }}
                                        dy={10}
                                        tickFormatter={(str) => formatYmdLabel(str, dateLocale, { day: 'numeric', month: 'short' })}
                                    />
                                    <YAxis
                                        orientation={isRTL ? 'right' : 'left'}
                                        axisLine={false}
                                        tickLine={false}
                                        tick={{ fontSize: 12, fill: '#94a3b8' }}
                                        tickFormatter={fmtCompactAxis}
                                    />
                                    <Tooltip
                                        contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', textAlign: isRTL ? 'right' : 'left' }}
                                        labelFormatter={(label) => formatYmdLabel(label, dateLocale, { day: 'numeric', month: 'short', year: 'numeric' })}
                                        formatter={(val, name) => [`${currency} ${fmt(val)}`, name]}
                                    />
                                    <Line
                                        type="monotone"
                                        dataKey="revenue"
                                        name={t('reports.net_revenue')}
                                        stroke="#0d9488"
                                        strokeWidth={2.5}
                                        dot={{ r: 3.5, fill: '#0d9488' }}
                                        activeDot={{ r: 6, fill: '#0d9488', stroke: '#fff', strokeWidth: 2 }}
                                    />
                                    <Line
                                        type="monotone"
                                        dataKey="netProfit"
                                        name={t('reports.net_profit')}
                                        stroke="#2563eb"
                                        strokeWidth={2}
                                        strokeDasharray="4 3"
                                        dot={{ r: 3, fill: '#2563eb' }}
                                        activeDot={{ r: 5 }}
                                    />
                                </LineChart>
                            </ResponsiveContainer>
                        )}
                    </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
                    <div className="flex items-center justify-between mb-6">
                        <div className={isRTL ? 'text-right' : 'text-left'}>
                            <h3 className="text-lg font-semibold text-slate-900">{t('reports.revenue_vs_expense')}</h3>
                            <p className="text-sm text-slate-500">{t('reports.profit_formula_hint')}</p>
                        </div>
                        <BarChart3 className="w-5 h-5 text-slate-400" />
                    </div>
                    <div className="h-72 w-full">
                        {!hasAnyActivity ? (
                            <div className="h-full flex flex-col items-center justify-center text-center bg-slate-50/70 rounded-xl border border-dashed border-slate-200 p-6">
                                <BarChart3 className="w-8 h-8 text-slate-300 mb-2" />
                                <p className="text-sm font-semibold text-slate-600">{t('reports.empty_period_title')}</p>
                                <p className="text-xs text-slate-400 mt-1 max-w-xs">{t('reports.empty_period_desc')}</p>
                            </div>
                        ) : (
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={trendData}>
                                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                                    <XAxis
                                        dataKey="date"
                                        axisLine={false}
                                        tickLine={false}
                                        tick={{ fontSize: 12, fill: '#94a3b8' }}
                                        dy={10}
                                        tickFormatter={(str) => formatYmdLabel(str, dateLocale, { day: 'numeric', month: 'short' })}
                                    />
                                    <YAxis
                                        orientation={isRTL ? 'right' : 'left'}
                                        axisLine={false}
                                        tickLine={false}
                                        tick={{ fontSize: 12, fill: '#94a3b8' }}
                                        tickFormatter={fmtCompactAxis}
                                    />
                                    <Tooltip
                                        contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', textAlign: isRTL ? 'right' : 'left' }}
                                        labelFormatter={(label) => formatYmdLabel(label, dateLocale, { day: 'numeric', month: 'short', year: 'numeric' })}
                                        formatter={(val, name) => [`${currency} ${fmt(val)}`, name]}
                                    />
                                    <Legend iconType="circle" />
                                    <Bar dataKey="revenue" fill="#0f172a" radius={[4, 4, 0, 0]} name={t('reports.net_revenue')} />
                                    <Bar dataKey="cogs" fill="#cbd5e1" radius={[4, 4, 0, 0]} name={t('reports.cogs')} />
                                    <Bar dataKey="expense" fill="#94a3b8" radius={[4, 4, 0, 0]} name={t('common.expense')} />
                                </BarChart>
                            </ResponsiveContainer>
                        )}
                    </div>
                </div>
            </div>

            {/* Summary & Right Column (1/3 + 2/3 matching original website layout) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                {/* Summary Box */}
                <div className="lg:col-span-1 bg-slate-50 border border-slate-200 rounded-2xl p-6 h-fit space-y-5">
                    <h3 className={`text-sm font-bold uppercase tracking-wider text-slate-400 ${isRTL ? 'text-right' : ''}`}>
                        {t('reports.summary')}
                    </h3>
                    <div className="space-y-4">
                        <div className="flex justify-between items-center text-sm">
                            <span className="text-slate-500">{t('reports.best_category')}</span>
                            <span className="font-semibold text-slate-900">{summary.bestCategory || t('reports.none_yet')}</span>
                        </div>
                        <div className="flex justify-between items-center text-sm">
                            <span className="text-slate-500">{t('reports.total_orders')}</span>
                            <span className="font-semibold tabular-nums">{summary.totalOrders}</span>
                        </div>
                        <div className="flex justify-between items-center text-sm">
                            <span className="text-slate-500">{t('reports.credit_notes_count')}</span>
                            <span className="font-semibold tabular-nums">{summary.creditNoteCount}</span>
                        </div>
                        <div className="flex justify-between items-center text-sm">
                            <span className="text-slate-500">{t('reports.avg_order_value')}</span>
                            <span className="font-semibold tabular-nums">{currency} {fmt(summary.avgOrderValue)}</span>
                        </div>
                    </div>

                    <div className="pt-4 border-t border-slate-200 space-y-2.5 text-sm">
                        <div className="flex justify-between items-center">
                            <span className="text-slate-500">{t('reports.net_revenue')}</span>
                            <span className="font-semibold tabular-nums text-slate-900">{currency} {fmt(stats.totalRevenue)}</span>
                        </div>
                        <div className="flex justify-between items-center">
                            <span className="text-slate-500">{t('reports.cogs')}</span>
                            <span className="tabular-nums text-slate-700">{fmtDeduction(stats.totalCost)}</span>
                        </div>
                        <div className="flex justify-between items-center pt-2 border-t border-slate-200">
                            <span className="font-medium text-slate-700">{t('reports.gross_profit')}</span>
                            <span className="font-semibold tabular-nums text-slate-900">{currency} {fmt(stats.grossProfit)}</span>
                        </div>
                        <div className="flex justify-between items-center">
                            <span className="text-slate-500">{t('reports.operating_expenses')}</span>
                            <span className="tabular-nums text-red-500">{fmtDeduction(stats.totalExpenses)}</span>
                        </div>
                        <div className="flex justify-between items-center pt-2 border-t border-slate-200 font-bold">
                            <span className="text-slate-900">{t('reports.net_profit')}</span>
                            <span className={`tabular-nums ${stats.netProfit >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                                {currency} {fmt(stats.netProfit)}
                            </span>
                        </div>
                    </div>

                    <div className="pt-4 border-t border-slate-200">
                        <div className="flex items-center gap-2 mb-2">
                            <AlertCircle className={`w-4 h-4 ${summary.lowStock > 0 ? 'text-amber-500' : 'text-emerald-600'}`} />
                            <span className={`text-xs font-bold uppercase ${summary.lowStock > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                                {t('reports.inventory_alerts')}
                            </span>
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">
                            {summary.lowStock > 0
                                ? `${summary.lowStock} ${t('products.low_stock_msg')}`
                                : t('products.stock_safe_msg')}
                        </p>
                    </div>
                </div>

                {/* Right Column Stack */}
                <div className="lg:col-span-2 space-y-8">
                    {/* Financial Log */}
                    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
                            <div>
                                <h3 className="text-sm font-bold text-slate-900 uppercase tracking-tight">{t('invoices.log')}</h3>
                                <p className="text-[11px] text-slate-400">{t('reports.financial_log_sub')}</p>
                            </div>
                            <span className="text-[10px] bg-slate-200 text-slate-600 px-2.5 py-0.5 rounded font-black tracking-widest uppercase">
                                {activeLogRows.length} {t('reports.active_days')}
                            </span>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-start">
                                <thead>
                                    <tr className="border-b border-slate-100 bg-white">
                                        <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-start">{t('common.date')}</th>
                                        <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-end">{t('reports.gross_sales')}</th>
                                        <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-end">{t('reports.returns_refunds')}</th>
                                        <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-end">{t('reports.net_revenue')}</th>
                                        <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-end">{t('reports.cogs')}</th>
                                        <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-end">{t('common.expense')}</th>
                                        <th className="px-4 py-3 text-[10px] font-bold text-slate-400 uppercase tracking-wider text-end">{t('reports.net_profit')}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50">
                                    {activeLogRows.length === 0 ? (
                                        <tr>
                                            <td colSpan="7" className="px-6 py-12 text-center">
                                                <p className="text-sm font-semibold text-slate-500">{t('reports.empty_period_title')}</p>
                                                <p className="text-xs text-slate-400 mt-1">{t('reports.empty_period_desc')}</p>
                                            </td>
                                        </tr>
                                    ) : (
                                        activeLogRows.map((row, idx) => (
                                            <tr key={row.date || idx} className={`${idx % 2 === 1 ? 'bg-slate-50/30' : ''} hover:bg-slate-50 transition-colors`}>
                                                <td className="px-4 py-3.5 text-xs font-medium text-slate-700 whitespace-nowrap">
                                                    <div>{formatYmdLabel(row.date, dateLocale, { day: 'numeric', month: 'short', year: 'numeric' })}</div>
                                                    {(row.invoiceCount > 0 || row.creditNoteCount > 0 || row.expenseCount > 0) && (
                                                        <div className="text-[10px] text-slate-400">
                                                            {row.invoiceCount > 0 && `${row.invoiceCount} inv `}
                                                            {row.creditNoteCount > 0 && `${row.creditNoteCount} CN `}
                                                            {row.expenseCount > 0 && `${row.expenseCount} exp`}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3.5 text-xs text-end tabular-nums text-slate-700 whitespace-nowrap">
                                                    {fmt(row.grossSales)}
                                                </td>
                                                <td className="px-4 py-3.5 text-xs text-end tabular-nums whitespace-nowrap">
                                                    <span className={row.refunds > 0 ? 'text-red-500 font-medium' : 'text-slate-400'}>
                                                        {fmtDeduction(row.refunds)}
                                                    </span>
                                                    {row.legacyRefunds > 0 && (
                                                        <div className="text-[10px] text-amber-700">
                                                            Legacy: {fmtDeduction(row.legacyRefunds)}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3.5 text-xs text-end tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                                    {fmt(row.revenue)}
                                                </td>
                                                <td className="px-4 py-3.5 text-xs text-end tabular-nums text-slate-600 whitespace-nowrap">
                                                    {fmt(row.cogs)}
                                                </td>
                                                <td className={`px-4 py-3.5 text-xs text-end tabular-nums font-medium whitespace-nowrap ${row.expense > 0 ? 'text-red-500' : 'text-slate-400'}`}>
                                                    {fmtDeduction(row.expense)}
                                                </td>
                                                <td className={`px-4 py-3.5 text-xs text-end tabular-nums font-bold whitespace-nowrap ${row.netProfit >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                                                    {fmt(row.netProfit)}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                                {activeLogRows.length > 0 && (
                                    <tfoot className="bg-slate-50/70 border-t border-slate-200 text-xs font-bold text-slate-900">
                                        <tr>
                                            <td className="px-4 py-3 text-start uppercase text-[10px] text-slate-500">{t('common.total')} ({currency})</td>
                                            <td className="px-4 py-3 text-end tabular-nums">{fmt(stats.grossSales)}</td>
                                            <td className="px-4 py-3 text-end tabular-nums text-red-500">{fmtDeduction(stats.creditNoteRefunds)}</td>
                                            <td className="px-4 py-3 text-end tabular-nums text-slate-900">{fmt(stats.totalRevenue)}</td>
                                            <td className="px-4 py-3 text-end tabular-nums text-slate-700">{fmt(stats.totalCost)}</td>
                                            <td className="px-4 py-3 text-end tabular-nums text-red-500">{fmtDeduction(stats.totalExpenses)}</td>
                                            <td className={`px-4 py-3 text-end tabular-nums ${stats.netProfit >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                                                {fmt(stats.netProfit)}
                                            </td>
                                        </tr>
                                    </tfoot>
                                )}
                            </table>
                        </div>
                    </div>

                    {/* GST / VAT Tax Summary Section (hidden cleanly on Kuwait when tax inactive and no historical tax) */}
                    {showTaxSummary && (
                        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 bg-indigo-50 rounded-xl flex items-center justify-center text-indigo-600">
                                        <Receipt className="w-5 h-5" />
                                    </div>
                                    <div>
                                        <h3 className="text-lg font-black text-slate-900 tracking-tight">
                                            {hasGstTaxMode ? t('reports.tax_summary') : t('reports.vat_summary')}
                                        </h3>
                                        <p className="text-xs text-slate-500 font-medium">
                                            {hasGstTaxMode ? t('reports.gst_sub') : t('reports.vat_sub')}
                                        </p>
                                    </div>
                                </div>

                                <div className="flex items-center gap-2">
                                    {!taxSummary.tax_active && taxSummary.has_historical_tax && (
                                        <span className="text-[11px] bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-1 rounded-lg font-medium">
                                            {t('reports.historical_tax_note')}
                                        </span>
                                    )}
                                    <button
                                        type="button"
                                        onClick={exportTaxCSV}
                                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${canExportReports
                                            ? 'bg-slate-900 text-white hover:bg-slate-800'
                                            : 'bg-slate-100 text-slate-400 border border-slate-200 hover:bg-slate-200'
                                            }`}
                                    >
                                        <Download className="w-3.5 h-3.5" />
                                        <span>{t('reports.export_tax_csv')}</span>
                                        {!canExportReports && <Lock className="w-3 h-3 ms-1" />}
                                    </button>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                                    <p className="text-[10px] font-black text-slate-400 uppercase">{t('reports.taxable_sales')}</p>
                                    <p className="text-base font-black text-slate-900 mt-1 tabular-nums">{currency} {fmt(taxSummary.sales?.taxable_total || 0)}</p>
                                </div>
                                <div className="bg-blue-50/60 p-3.5 rounded-xl border border-blue-100">
                                    <p className="text-[10px] font-black text-blue-500 uppercase">{t('reports.total_tax_collected')}</p>
                                    <p className="text-base font-black text-blue-700 mt-1 tabular-nums">{currency} {fmt(taxSummary.sales?.tax_total || 0)}</p>
                                </div>
                                <div className="bg-rose-50/60 p-3.5 rounded-xl border border-rose-100">
                                    <p className="text-[10px] font-black text-rose-500 uppercase">{t('reports.credit_note_reversals')}</p>
                                    <p className="text-base font-black text-rose-700 mt-1 tabular-nums">{fmtDeduction(taxSummary.credit_notes?.tax_total || 0)}</p>
                                </div>
                                <div className="bg-emerald-50/70 p-3.5 rounded-xl border border-emerald-200">
                                    <p className="text-[10px] font-black text-emerald-600 uppercase">{t('reports.net_tax_liability')}</p>
                                    <p className="text-base font-black text-emerald-800 mt-1 tabular-nums">{currency} {fmt(taxSummary.net_liability?.tax_total || 0)}</p>
                                </div>
                            </div>

                            {(taxSummary.rateBreakdown || []).length > 0 && (
                                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                                    <table className="w-full text-xs">
                                        <thead className="bg-slate-50 text-slate-500 text-[10px] font-black uppercase border-b border-slate-200">
                                            <tr>
                                                <th className="py-2 px-3 text-start">{hasGstTaxMode ? 'Tax Slab' : 'VAT %'}</th>
                                                <th className="py-2 px-3 text-end">Net Taxable</th>
                                                {hasGstTaxMode ? (
                                                    <>
                                                        <th className="py-2 px-3 text-end">CGST</th>
                                                        <th className="py-2 px-3 text-end">SGST</th>
                                                        <th className="py-2 px-3 text-end">IGST</th>
                                                    </>
                                                ) : (
                                                    <th className="py-2 px-3 text-end">CN Reversal</th>
                                                )}
                                                <th className="py-2 px-3 text-end">Net Tax</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {taxSummary.rateBreakdown.map((rb, idx) => (
                                                <tr key={idx}>
                                                    <td className="py-2 px-3 font-black text-slate-900">{rb.rate_pct}%</td>
                                                    <td className="py-2 px-3 text-end font-semibold tabular-nums">{fmt(rb.net_taxable || 0)}</td>
                                                    {hasGstTaxMode ? (
                                                        <>
                                                            <td className="py-2 px-3 text-end tabular-nums">{fmt(rb.cgst || 0)}</td>
                                                            <td className="py-2 px-3 text-end tabular-nums">{fmt(rb.sgst || 0)}</td>
                                                            <td className="py-2 px-3 text-end tabular-nums">{fmt(rb.igst || 0)}</td>
                                                        </>
                                                    ) : (
                                                        <td className="py-2 px-3 text-end text-rose-600 tabular-nums">{fmtDeduction(rb.reversed_tax || 0)}</td>
                                                    )}
                                                    <td className="py-2 px-3 text-end font-black text-[#024282] tabular-nums">{fmt(rb.net_tax || 0)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}

                            {hasGstTaxMode && (taxSummary.hsnSummary || []).length > 0 && (
                                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                                    <table className="w-full text-xs">
                                        <thead className="bg-slate-50 text-slate-500 text-[10px] font-black uppercase border-b border-slate-200">
                                            <tr>
                                                <th className="py-2 px-3 text-start">HSN / SAC</th>
                                                <th className="py-2 px-3 text-center">GST %</th>
                                                <th className="py-2 px-3 text-center">Net Qty</th>
                                                <th className="py-2 px-3 text-end">Taxable Value</th>
                                                <th className="py-2 px-3 text-end">Tax Amount</th>
                                                <th className="py-2 px-3 text-end">Total Value</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {taxSummary.hsnSummary.map((h, idx) => (
                                                <tr key={idx}>
                                                    <td className="py-2 px-3 font-mono font-bold text-slate-900">{h.hsn_sac}</td>
                                                    <td className="py-2 px-3 text-center font-bold">{h.rate_pct}%</td>
                                                    <td className="py-2 px-3 text-center font-bold tabular-nums">{h.quantity}</td>
                                                    <td className="py-2 px-3 text-end tabular-nums">{fmt(h.taxable_value || 0)}</td>
                                                    <td className="py-2 px-3 text-end font-bold text-[#024282] tabular-nums">{fmt(h.tax_amount || 0)}</td>
                                                    <td className="py-2 px-3 text-end font-black tabular-nums">{fmt(h.total_value || 0)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Due Payment Reports Section */}
                    <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
                        <div className="flex items-center gap-3 mb-6">
                            <div className="w-10 h-10 bg-blue-50 rounded-xl flex items-center justify-center text-blue-600">
                                <Wallet className="w-5 h-5" />
                            </div>
                            <h3 className="text-lg font-black text-slate-900 tracking-tight">{t('reports.due_reports')}</h3>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="space-y-4">
                                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">{t('reports.collection_summary')}</p>
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="bg-blue-50/50 p-4 rounded-2xl border border-blue-100">
                                        <p className="text-[10px] font-black text-blue-400 uppercase">{t('reports.this_period')}</p>
                                        <p className="text-xl font-black text-blue-600 mt-1 tabular-nums">{currency} {fmt(stats.totalDueCollected)}</p>
                                    </div>
                                    <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200">
                                        <p className="text-[10px] font-black text-slate-400 uppercase">{t('reports.pending_total')}</p>
                                        <p className="text-xl font-black text-slate-900 mt-1 tabular-nums">{currency} {fmt(stats.totalPendingDues)}</p>
                                    </div>
                                </div>
                            </div>
                            <div className="bg-slate-50 rounded-2xl p-5 border border-slate-200">
                                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4 inline-block">{t('reports.collection_trends')}</p>
                                <div className="space-y-3">
                                    <div className="flex justify-between items-center bg-white p-3 rounded-xl border border-slate-100">
                                        <span className="text-xs font-bold text-slate-600">{t('reports.today_collection')}</span>
                                        <span className="text-sm font-black text-slate-900 tabular-nums">{currency} {fmt(stats.dueCollectedToday)}</span>
                                    </div>
                                    <div className="flex justify-between items-center bg-white p-3 rounded-xl border border-slate-100">
                                        <span className="text-xs font-bold text-slate-600">{t('reports.this_week')}</span>
                                        <span className="text-sm font-black text-slate-900 tabular-nums">{currency} {fmt(stats.dueCollectedWeek)}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Advanced Analytics - Gold+ or Demo preview */}
                    <div className="bg-white border border-slate-200 rounded-2xl p-8 shadow-sm relative overflow-hidden">
                        {!canViewAnalytics && (
                            <div className="absolute inset-0 bg-slate-50/60 backdrop-blur-[2px] z-10 flex flex-col items-center justify-center p-6 text-center">
                                <div className="w-16 h-16 bg-white rounded-2xl shadow-xl flex items-center justify-center mb-4">
                                    <Sparkles className="w-8 h-8 text-blue-600" />
                                </div>
                                <h4 className="text-xl font-black text-slate-900">Unlock Advanced Insights</h4>
                                <p className="text-slate-500 text-sm mt-2 max-w-sm">
                                    Get category breakthroughs, peak hour analysis, and top customer trends with Hisabi-POS Gold.
                                </p>
                                <button
                                    type="button"
                                    onClick={() => setIsPricingModalOpen(true)}
                                    className="mt-6 px-6 py-2.5 bg-blue-600 text-white rounded-xl font-bold text-sm shadow-lg shadow-blue-600/25 hover:bg-blue-700 transition-all"
                                >
                                    {t('common.upgrade')}
                                </button>
                            </div>
                        )}

                        <div className="flex items-center gap-3 mb-8">
                            <div className="w-10 h-10 bg-teal-50 rounded-xl flex items-center justify-center text-teal-600">
                                <PieChart className="w-5 h-5" />
                            </div>
                            <h3 className="text-lg font-black text-slate-900 tracking-tight">{t('reports.advanced_analytics')}</h3>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
                            {/* Category Mix */}
                            <div className="space-y-6">
                                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 flex items-center gap-2">
                                    <PieChart className="w-3 h-3" /> {t('reports.sales_by_category')}
                                </p>
                                <div className="space-y-4">
                                    {categoryStats.list.length > 0 ? (
                                        categoryStats.list.map((cat, i) => (
                                            <div key={i} className="space-y-1.5">
                                                <div className="flex justify-between text-xs font-bold">
                                                    <span className="text-slate-600">{cat.name}</span>
                                                    <span className="text-slate-900 tabular-nums">{currency} {fmt(cat.revenue)}</span>
                                                </div>
                                                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                                                    <div
                                                        className="h-full bg-teal-500 rounded-full"
                                                        style={{ width: `${Math.max(4, Math.min(100, (Number(cat.revenue || 0) / categoryStats.maxRev) * 100))}%` }}
                                                    />
                                                </div>
                                            </div>
                                        ))
                                    ) : (
                                        <p className="text-sm text-slate-400 italic">{t('reports.none_yet')}</p>
                                    )}
                                </div>
                            </div>

                            {/* Peak Hours & Customers */}
                            <div className="space-y-8">
                                <div className="space-y-4">
                                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 flex items-center gap-2">
                                        <Clock className="w-3 h-3" /> {t('reports.peak_hours')}
                                    </p>
                                    <div className="flex items-end gap-1.5 h-20 px-1">
                                        {hourBars.bars.map((bar) => (
                                            <div key={bar.hour} className="flex-1 group relative">
                                                <div className="h-16 flex items-end">
                                                    <div
                                                        className={`w-full rounded-t-sm transition-all ${bar.count > 0 ? 'bg-blue-500 group-hover:bg-blue-600' : 'bg-blue-100 group-hover:bg-blue-200'}`}
                                                        style={{
                                                            height: bar.count > 0
                                                                ? `${Math.max(18, Math.round((bar.count / hourBars.maxCount) * 100))}%`
                                                                : '10%'
                                                        }}
                                                    />
                                                </div>
                                                <div className="absolute -top-6 left-1/2 -translate-x-1/2 bg-slate-800 text-white text-[9px] px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none z-20">
                                                    {bar.hour}:00 · {bar.count}
                                                </div>
                                                <span className="block text-[8px] text-slate-400 mt-1 text-center font-bold tabular-nums">{bar.hour}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                <div className="space-y-4">
                                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1 flex items-center gap-2">
                                        <UserCheck className="w-3 h-3" /> {t('reports.frequent_customers')}
                                    </p>
                                    <div className="space-y-2">
                                        {(advancedData?.topCustomers || []).length > 0 ? (
                                            advancedData.topCustomers.slice(0, 4).map((cust, i) => (
                                                <div key={i} className="flex items-center justify-between p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                                                    <div className="flex items-center gap-2.5 min-w-0">
                                                        <div className="w-7 h-7 bg-white rounded-lg flex items-center justify-center text-[10px] font-black border border-slate-200 shrink-0">
                                                            {cust.name.substring(0, 2).toUpperCase()}
                                                        </div>
                                                        <div className="text-xs font-bold text-slate-900 truncate">{cust.name}</div>
                                                    </div>
                                                    <div className="flex items-center gap-2 shrink-0">
                                                        <span className="text-[11px] font-semibold text-slate-600 tabular-nums">{currency} {fmt(cust.spent)}</span>
                                                        <span className="text-[10px] font-black text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full">
                                                            {cust.visits} visits
                                                        </span>
                                                    </div>
                                                </div>
                                            ))
                                        ) : (
                                            <p className="text-xs text-slate-400 italic">{t('reports.none_yet')}</p>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <PricingModal
                isOpen={isPricingModalOpen}
                onClose={() => setIsPricingModalOpen(false)}
            />
        </div>
    );
};

export default Reports;
