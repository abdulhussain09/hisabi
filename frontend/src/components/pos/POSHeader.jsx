import { useTranslation } from 'react-i18next';
import {
    Receipt, FilePlus2, PauseCircle, FolderOpen,
    Wifi, WifiOff, RefreshCw, UserCheck, Calendar, Hash, Globe
} from 'lucide-react';

const POSHeader = ({
    nextInvoiceLabel,
    invoiceDate,
    cashierName,
    cashierRole,
    isOnline,
    pendingOfflineCount,
    syncingOffline,
    heldBillsCount,
    hasItems,
    onNewBill,
    onHoldBill,
    onOpenHeldBills,
    onSyncOffline
}) => {
    const { t, i18n } = useTranslation();

    const toggleLanguage = () => {
        const nextLang = i18n.language === 'ar' ? 'en' : 'ar';
        i18n.changeLanguage(nextLang);
        document.documentElement.dir = nextLang === 'ar' ? 'rtl' : 'ltr';
    };

    return (
        <header className="bg-[#172B4D] text-white rounded-2xl px-4 py-3 shadow-sm border border-[#1E3A63] flex flex-wrap items-center justify-between gap-3">
            {/* Left: Title + Invoice Metadata */}
            <div className="flex flex-wrap items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#2563EB] text-white flex items-center justify-center shadow-xs flex-shrink-0">
                    <Receipt className="w-5 h-5" />
                </div>
                <div>
                    <div className="flex items-center gap-2">
                        <h1 className="text-base sm:text-lg font-black text-white tracking-tight">
                            {t('pos.title')}
                        </h1>
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${isOnline ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30' : 'bg-amber-500/20 text-amber-200 border border-amber-400/30'}`}>
                            {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                            {isOnline ? t('pos.online') : t('pos.offline')}
                        </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300 font-semibold mt-0.5">
                        <span className="inline-flex items-center gap-1 font-mono text-white">
                            <Hash className="w-3 h-3 text-blue-300" />
                            {t('pos.invoice_no')}: <strong className="text-blue-200">{nextInvoiceLabel}</strong>
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3 h-3 text-slate-400" />
                            {invoiceDate}
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <UserCheck className="w-3 h-3 text-slate-400" />
                            {t('pos.cashier')}: <strong className="text-white">{cashierName}</strong>
                            {cashierRole && (
                                <span className="px-1.5 py-0.2 rounded bg-white/10 text-[10px] uppercase tracking-wider text-slate-200">
                                    {cashierRole}
                                </span>
                            )}
                        </span>
                    </div>
                </div>
            </div>

            {/* Right: Workstation Actions */}
            <div className="flex flex-wrap items-center gap-2">
                <button
                    type="button"
                    onClick={toggleLanguage}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-bold bg-white/10 text-slate-100 hover:bg-white/20 transition-all"
                    title={t('common.language')}
                >
                    <Globe className="w-3.5 h-3.5 text-blue-300" />
                    <span>{i18n.language === 'ar' ? 'EN' : 'AR'}</span>
                </button>

                {pendingOfflineCount > 0 && (
                    <button
                        type="button"
                        onClick={onSyncOffline}
                        disabled={!isOnline || syncingOffline}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-amber-400/20 text-amber-100 border border-amber-400/40 hover:bg-amber-400/30 disabled:opacity-50 transition-all"
                        title={t('pos.sync_pending')}
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${syncingOffline ? 'animate-spin' : ''}`} />
                        <span>{t('pos.sync_pending')} ({pendingOfflineCount})</span>
                    </button>
                )}

                <button
                    type="button"
                    onClick={onOpenHeldBills}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-white/10 text-slate-100 hover:bg-white/20 transition-all"
                >
                    <FolderOpen className="w-3.5 h-3.5 text-slate-300" />
                    <span>{t('pos.held_bills')}</span>
                    {heldBillsCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-[#2563EB] text-white text-[10px] font-black">
                            {heldBillsCount}
                        </span>
                    )}
                </button>

                <button
                    type="button"
                    onClick={onHoldBill}
                    disabled={!hasItems}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-amber-500/20 text-amber-100 border border-amber-400/40 hover:bg-amber-500/30 disabled:opacity-40 transition-all"
                    title="F7"
                >
                    <PauseCircle className="w-3.5 h-3.5" />
                    <span>{t('pos.hold_bill')}</span>
                </button>

                <button
                    type="button"
                    onClick={onNewBill}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black bg-[#2563EB] text-white hover:bg-blue-600 transition-all shadow-xs"
                >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>{t('pos.new_bill')}</span>
                </button>
            </div>
        </header>
    );
};

export default POSHeader;
