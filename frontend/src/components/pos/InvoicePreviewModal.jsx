import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Printer, Download, FilePlus2, CheckCircle2, Loader2 } from 'lucide-react';
import InvoiceRenderer from '../invoice/InvoiceRenderer';
import api from '../../api/axios';

const InvoicePreviewModal = ({ invoice, shop, onNewBill, onClose }) => {
    const { t } = useTranslation();
    const [downloading, setDownloading] = useState(false);

    if (!invoice) return null;

    const handleDownloadPDF = async () => {
        if (!invoice.id) return;
        setDownloading(true);
        try {
            const response = await api.get(`/invoices/${invoice.id}/pdf`, { responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `invoice_${String(invoice.invoice_number || '1').padStart(4, '0')}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch (err) {
            alert(err.response?.data?.error || t('invoices.errors.download_failed'));
        } finally {
            setDownloading(false);
        }
    };

    const handlePrint = () => {
        window.print();
    };

    return (
        <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex flex-col overflow-hidden print:static print:bg-white print:block">
            {/* Top Action Bar (hidden when printing) */}
            <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 print:hidden">
                <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                        <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div>
                        <h2 className="text-sm font-black text-slate-900">
                            Invoice #{String(invoice.invoice_number || '1').padStart(4, '0')} Saved
                        </h2>
                        <p className="text-xs text-slate-500">
                            {invoice.customer_name || t('pos.walk_in')}
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={handlePrint}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 text-slate-800 hover:bg-slate-200 text-xs font-bold transition-all"
                    >
                        <Printer className="w-4 h-4" />
                        <span>{t('pos.print_receipt')}</span>
                    </button>

                    {invoice.id && (
                        <button
                            type="button"
                            onClick={handleDownloadPDF}
                            disabled={downloading}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-50 text-[#024282] border border-blue-200 hover:bg-blue-100 text-xs font-bold transition-all disabled:opacity-50"
                        >
                            {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                            <span>{t('common.download')} PDF</span>
                        </button>
                    )}

                    <button
                        type="button"
                        onClick={onNewBill}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#024282] text-white hover:bg-blue-800 text-xs font-black transition-all shadow-sm"
                    >
                        <FilePlus2 className="w-4 h-4" />
                        <span>{t('pos.new_bill')}</span>
                    </button>

                    <button
                        type="button"
                        onClick={onClose}
                        className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                        title={t('common.cancel')}
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>
            </div>

            {/* Scrollable A4 Preview */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-8 flex justify-center print:p-0 print:overflow-visible">
                <div className="print:w-full">
                    <InvoiceRenderer invoice={invoice} shop={shop} />
                </div>
            </div>
        </div>
    );
};

export default InvoicePreviewModal;
