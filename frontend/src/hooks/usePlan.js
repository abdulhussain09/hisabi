import { useAuth } from '../context/AuthContext';
import { getPlanLimits, FEATURE_MAP } from '../utils/planUtils';

/**
 * usePlan Hook
 * Provides helpers to check if a feature or route is locked for the current user.
 */
export const usePlan = () => {
    const { user } = useAuth();
    const plan = user?.shop?.plan || 'free';
    const isDemo = Boolean(user?.shop?.is_demo || user?.is_demo);
    const demoUsage = user?.shop?.demo_usage || (isDemo ? {
        is_demo: true,
        used: Number(user?.shop?.demo_invoices_used || 0),
        limit: Number(user?.shop?.demo_invoice_limit || 10),
        remaining: Math.max(0, Number(user?.shop?.demo_invoice_limit || 10) - Number(user?.shop?.demo_invoices_used || 0)),
        limit_reached: Number(user?.shop?.demo_invoices_used || 0) >= Number(user?.shop?.demo_invoice_limit || 10)
    } : null);
    const limits = getPlanLimits(plan);

    /**
     * Checks if a specific feature or path is locked.
     * Demo accounts have read-only access to Reports & Analytics while blocking
     * paid-only mutations and entitlements.
     * @param {string} identifier - e.g. '/reports' or 'customBranding'
     */
    const isLocked = (identifier) => {
        const featureKey = FEATURE_MAP[identifier] || identifier;

        if (isDemo) {
            if (identifier === '/reports' || featureKey === 'reports' || featureKey === 'advancedAnalytics') {
                return false;
            }
            if (['suppliers', 'purchases', 'discountCodes', 'salesTargets', 'customBranding', 'prioritySupport', 'multipleLocations'].includes(featureKey)) {
                return true;
            }
        }

        if (limits.features && typeof limits.features[featureKey] !== 'undefined') {
            return !limits.features[featureKey];
        }

        return false; // Default to unlocked if unknown
    };

    const getLimit = (type) => {
        return limits[type];
    };

    return {
        plan,
        limits,
        isLocked,
        getLimit,
        isDemo,
        demoUsage,
        isPremium: !isDemo && plan === 'premium',
        isGold: !isDemo && plan === 'gold',
        isFree: plan === 'free',
    };
};

export default usePlan;
