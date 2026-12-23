import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, UserPlus, Loader2 } from 'lucide-react';
import api from '../../api/axios';

const QuickCustomerModal = ({ onClose, onCreated }) => {
    const { t } = useTranslation();
    const [formData, setFormData] = useState({
        name: '',
        phone: '',
        address: ''
    });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!formData.name.trim()) {
            setError('Customer name is required');
            return;
        }
        setSaving(true);
        setError('');
        try {
            const res = await api.post('/customers', {
                name: formData.name.trim(),
                phone: formData.phone.trim() || null,
                address: formData.address.trim() || null
            });
            onCreated(res.data);
            onClose();
        } catch (err) {
            setError(err.response?.data?.error || t('customers.errors.save_failed'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <div className="modal-box max-w-md">
                <div className="modal-header">
                    <h2 className="modal-title flex items-center gap-2">
                        <UserPlus className="w-4 h-4 text-[#024282]" />
                        {t('pos.new_customer')}
                    </h2>
                    <button type="button" onClick={onClose} className="btn-icon">
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <form onSubmit={handleSubmit}>
                    <div className="modal-body space-y-3">
                        {error && (
                            <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-bold text-red-700">
                                {error}
                            </div>
                        )}
                        <div>
                            <label className="form-label">{t('pos.customer_name')} *</label>
                            <input
                                type="text"
                                autoFocus
                                required
                                value={formData.name}
                                onChange={(e) => setFormData((p) => ({ ...p, name: e.target.value }))}
                                placeholder={t('customers.placeholder')}
                                className="input-field"
                            />
                        </div>
                        <div>
                            <label className="form-label">{t('pos.customer_phone')}</label>
                            <input
                                type="text"
                                value={formData.phone}
                                onChange={(e) => setFormData((p) => ({ ...p, phone: e.target.value }))}
                                placeholder="+91 / +971..."
                                className="input-field"
                            />
                        </div>
                        <div>
                            <label className="form-label">{t('pos.billing_address')}</label>
                            <textarea
                                rows={2}
                                value={formData.address}
                                onChange={(e) => setFormData((p) => ({ ...p, address: e.target.value }))}
                                placeholder="City, State..."
                                className="input-field resize-none"
                            />
                        </div>
                    </div>

                    <div className="modal-footer">
                        <button type="button" onClick={onClose} className="btn-ghost flex-1">
                            {t('common.cancel')}
                        </button>
                        <button type="submit" disabled={saving} className="btn-primary flex-1">
                            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : t('common.save')}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};

export default QuickCustomerModal;
