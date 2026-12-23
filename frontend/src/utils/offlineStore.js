/**
 * Offline POS Store using browser IndexedDB (Zero External Dependencies)
 * Manages product catalog caching, offline invoice submission queue,
 * local held bills, and active POS draft persistence with localStorage fallback.
 */

const DB_NAME = 'hisabi_offline_db';
const DB_VERSION = 2;
const HELD_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const DRAFT_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours

export function makeScopeKey(shopId, userId) {
    return `${shopId || 'anon'}:${userId || 'user'}`;
}

function openDB() {
    return new Promise((resolve, reject) => {
        if (typeof window === 'undefined' || !window.indexedDB) {
            return reject(new Error('IndexedDB not supported in this environment'));
        }
        const request = window.indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains('products')) {
                db.createObjectStore('products', { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains('offline_invoices')) {
                db.createObjectStore('offline_invoices', { keyPath: 'client_id' });
            }
            if (!db.objectStoreNames.contains('held_bills')) {
                db.createObjectStore('held_bills', { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains('active_draft')) {
                db.createObjectStore('active_draft', { keyPath: 'scopeKey' });
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function txComplete(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });
}

function reqToPromise(req) {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

// ─── Products Cache ──────────────────────────────────────────────────────────

export async function cacheProducts(products) {
    try {
        const db = await openDB();
        const tx = db.transaction('products', 'readwrite');
        const store = tx.objectStore('products');
        store.clear();
        for (const item of products) {
            store.put(item);
        }
        await txComplete(tx);
        return true;
    } catch (e) {
        console.warn('[OfflineStore] Failed to cache products:', e);
        return false;
    }
}

export async function getCachedProducts() {
    try {
        const db = await openDB();
        const tx = db.transaction('products', 'readonly');
        const store = tx.objectStore('products');
        const result = await reqToPromise(store.getAll());
        return result || [];
    } catch (e) {
        console.warn('[OfflineStore] Failed to fetch cached products:', e);
        return [];
    }
}

// ─── Offline Invoices Queue ──────────────────────────────────────────────────

export async function queueOfflineInvoice(invoiceData) {
    try {
        const db = await openDB();
        const tx = db.transaction('offline_invoices', 'readwrite');
        const store = tx.objectStore('offline_invoices');
        const client_id = invoiceData.idempotency_key || ('off_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7));
        const record = {
            client_id,
            timestamp: new Date().toISOString(),
            data: invoiceData
        };
        store.put(record);
        await txComplete(tx);
        return record;
    } catch (e) {
        console.error('[OfflineStore] Failed to queue offline invoice:', e);
        throw e;
    }
}

export async function getPendingOfflineInvoices() {
    try {
        const db = await openDB();
        const tx = db.transaction('offline_invoices', 'readonly');
        const store = tx.objectStore('offline_invoices');
        const result = await reqToPromise(store.getAll());
        return result || [];
    } catch {
        return [];
    }
}

export async function removeOfflineInvoice(client_id) {
    try {
        const db = await openDB();
        const tx = db.transaction('offline_invoices', 'readwrite');
        const store = tx.objectStore('offline_invoices');
        store.delete(client_id);
        await txComplete(tx);
        return true;
    } catch {
        return false;
    }
}

// ─── Local Held Bills (Browser-Local Workstation State) ──────────────────────

const lsHeldKey = (scopeKey) => `hisabi_held_bills_${scopeKey}`;
const lsDraftKey = (scopeKey) => `hisabi_active_draft_${scopeKey}`;

export async function listHeldBills(scopeKey) {
    const now = Date.now();
    try {
        const db = await openDB();
        const tx = db.transaction('held_bills', 'readwrite');
        const store = tx.objectStore('held_bills');
        const all = (await reqToPromise(store.getAll())) || [];
        const valid = [];
        for (const rec of all) {
            if (rec.expiresAt && rec.expiresAt < now) {
                store.delete(rec.id);
            } else if (rec.scopeKey === scopeKey) {
                valid.push(rec);
            }
        }
        await txComplete(tx);
        return valid.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } catch {
        try {
            const raw = localStorage.getItem(lsHeldKey(scopeKey));
            const arr = raw ? JSON.parse(raw) : [];
            return arr.filter((r) => !r.expiresAt || r.expiresAt >= now).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        } catch {
            return [];
        }
    }
}

export async function saveHeldBill(scopeKey, billData, label = '') {
    const now = Date.now();
    const record = {
        id: 'hold_' + now + '_' + Math.random().toString(36).substring(2, 7),
        scopeKey,
        label: label || billData?.customer?.customer_name || 'Walk-in Hold',
        createdAt: now,
        expiresAt: now + HELD_TTL_MS,
        data: billData
    };
    try {
        const db = await openDB();
        const tx = db.transaction('held_bills', 'readwrite');
        const store = tx.objectStore('held_bills');
        store.put(record);
        await txComplete(tx);
        return record;
    } catch {
        try {
            const existing = await listHeldBills(scopeKey);
            localStorage.setItem(lsHeldKey(scopeKey), JSON.stringify([record, ...existing]));
            return record;
        } catch {
            return record;
        }
    }
}

export async function deleteHeldBill(id, scopeKey) {
    try {
        const db = await openDB();
        const tx = db.transaction('held_bills', 'readwrite');
        tx.objectStore('held_bills').delete(id);
        await txComplete(tx);
        return true;
    } catch {
        try {
            if (scopeKey) {
                const existing = await listHeldBills(scopeKey);
                localStorage.setItem(lsHeldKey(scopeKey), JSON.stringify(existing.filter((r) => r.id !== id)));
            }
            return true;
        } catch {
            return false;
        }
    }
}

// ─── Active Draft Persistence ────────────────────────────────────────────────

export async function saveActiveDraft(scopeKey, draftData) {
    const now = Date.now();
    const record = {
        scopeKey,
        updatedAt: now,
        expiresAt: now + DRAFT_TTL_MS,
        data: draftData
    };
    try {
        const db = await openDB();
        const tx = db.transaction('active_draft', 'readwrite');
        tx.objectStore('active_draft').put(record);
        await txComplete(tx);
        return true;
    } catch {
        try {
            localStorage.setItem(lsDraftKey(scopeKey), JSON.stringify(record));
            return true;
        } catch {
            return false;
        }
    }
}

export async function getActiveDraft(scopeKey) {
    const now = Date.now();
    try {
        const db = await openDB();
        const tx = db.transaction('active_draft', 'readonly');
        const rec = await reqToPromise(tx.objectStore('active_draft').get(scopeKey));
        if (!rec) return null;
        if (rec.expiresAt && rec.expiresAt < now) {
            await clearActiveDraft(scopeKey);
            return null;
        }
        return rec.data || null;
    } catch {
        try {
            const raw = localStorage.getItem(lsDraftKey(scopeKey));
            if (!raw) return null;
            const rec = JSON.parse(raw);
            if (rec.expiresAt && rec.expiresAt < now) {
                localStorage.removeItem(lsDraftKey(scopeKey));
                return null;
            }
            return rec.data || null;
        } catch {
            return null;
        }
    }
}

export async function clearActiveDraft(scopeKey) {
    try {
        const db = await openDB();
        const tx = db.transaction('active_draft', 'readwrite');
        tx.objectStore('active_draft').delete(scopeKey);
        await txComplete(tx);
    } catch { /* ignore */ }
    try {
        localStorage.removeItem(lsDraftKey(scopeKey));
    } catch { /* ignore */ }
    return true;
}
