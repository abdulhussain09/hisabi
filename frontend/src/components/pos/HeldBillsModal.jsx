import { useTranslation } from 'react-i18next';
import { X, FolderOpen, RotateCcw, Trash2, ShoppingBag, Clock } from 'lucide-react';
import { formatCurrency } from '../../utils/currencyUtils';

const HeldBillsModal = ({ heldBills = [], currency = 'INR', onClose, onRestore, onDelete }) => {
    const { t } = useTranslation();

    return (
        <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div className="modal-box max-w-lg max-h-[85vh] flex flex-col">
                <div className="modal-header">
                    <h2 className="modal-title flex items-center gap-2">
                        <FolderOpen className="w-4 h-4 text-[#024282]" />
                        {t('pos.held_bills')} ({heldBills.length})
                    </h2>
                    <button type="button" onClick={onClose} className="btn-icon">
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <div className="modal-body overflow-y-auto space-y-2.5 flex-1">
                    {heldBills.length === 0 ? (
                        <div className="py-10 text-center text-slate-400">
                            <FolderOpen className="w-8 h-8 mx-auto mb-2 opacity-40" />
                            <p className="text-sm font-bold text-slate-500">No held bills in this browser</p>
                            <p className="text-xs mt-1">Press Hold Bill (F7) to park an incomplete bill locally.</p>
                        </div>
                    ) : (
                        heldBills.map((hb) => {
                            const items = hb.data?.items || [];
                            const totalQty = items.reduce((sum, i) => sum + Number(i.quantity || 0), 0);
                            const approxTotal = items.reduce(
                                (sum, i) => sum + Math.max(0, Number(i.entered_unit_price ?? i.unit_price ?? 0) * Number(i.quantity || 1) - Number(i.discount || 0)),
                                0
                            );
                            return (
                                <div
                                    key={hb.id}
                                    className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3 hover:border-blue-200 transition-all"
                                >
                                    <div className="min-w-0">
                                        <p className="text-sm font-black text-slate-900 truncate">
                                            {hb.data?.customer?.customer_name || hb.label || t('pos.walk_in')}
                                        </p>
                                        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 font-medium mt-1">
                                            <span className="inline-flex items-center gap-1">
                                                <ShoppingBag className="w-3 h-3" /> {items.length} lines ({totalQty} qty)
                                            </span>
                                            <span className="inline-flex items-center gap-1">
                                                <Clock className="w-3 h-3" /> {new Date(hb.createdAt).toLocaleString()}
                                            </span>
                                            <span className="font-bold text-slate-800">
                                                ~{formatCurrency(approxTotal, currency, true)}
                                            </span>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-shrink-0">
                                        <button
                                            type="button"
                                            onClick={() => onRestore(hb)}
                                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#024282] text-white text-xs font-bold hover:bg-blue-800 transition-all"
                                        >
                                            <RotateCcw className="w-3.5 h-3.5" /> Restore
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => onDelete(hb.id)}
                                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-all"
                                            title={t('common.delete')}
                                        >
                                            <Trash2 className="w-4 h-4" />
                                        </button>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>

                <div className="modal-footer">
                    <button type="button" onClick={onClose} className="btn-ghost w-full">
                        {t('common.cancel')}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default HeldBillsModal;
