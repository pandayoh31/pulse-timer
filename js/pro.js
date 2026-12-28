// Module "Pro" côté client : achat Stripe Checkout + clé de licence.
// Le serveur (server/server.js) crée la session Stripe et délivre la licence.
import * as store from './storage.js';

// Si l'app web est hébergée ailleurs que l'API, définir window.PULSE_API = 'https://api.mondomaine.fr'
const API = (window.PULSE_API || '').replace(/\/$/, '');

// Fonctions réservées à la version Pro (modifiable librement).
export const PRO_FEATURES = {
  sequence: true,      // onglet Séquence personnalisée
  voice: true,         // coach vocal
  unlimitedPresets: true,
};
export const FREE_PRESET_LIMIT = 3;

let lic = store.get('license', { key: null, plan: null, exp: null, checkedAt: 0 });

// Version personnelle (npm run build:perso) : tout est débloqué, sans serveur ni achat.
export const PERSONAL = window.PULSE_PERSONAL === true;

export function isPro() {
  if (PERSONAL) return true;
  if (!lic.key) return false;
  if (lic.exp && lic.exp * 1000 < Date.now()) return false;
  return true;
}
export const license = () => ({ ...lic });

export function can(feature) {
  return !PRO_FEATURES[feature] || isPro();
}

function save(next) {
  lic = { ...lic, ...next };
  store.set('license', lic);
  document.body.classList.toggle('is-pro', isPro());
}

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

let cachedConfig = null;
export async function getConfig() {
  if (cachedConfig) return cachedConfig;
  cachedConfig = await api('/api/config');
  return cachedConfig;
}

export async function checkout(planId) {
  const { url } = await api('/api/checkout', {
    method: 'POST',
    body: JSON.stringify({ plan: planId, returnUrl: location.origin + location.pathname }),
  });
  location.href = url;
}

/** À appeler au démarrage : gère le retour de Stripe Checkout (?checkout=success&session_id=…). */
export async function handleReturn() {
  const p = new URLSearchParams(location.search);
  const status = p.get('checkout');
  if (!status) return null;
  history.replaceState(null, '', location.pathname);
  if (status === 'cancel') return { cancelled: true };
  const sid = p.get('session_id');
  if (!sid) return null;
  const data = await api('/api/checkout/verify?session_id=' + encodeURIComponent(sid));
  save({ key: data.key, plan: data.plan, exp: data.exp, checkedAt: Date.now() });
  return data;
}

export async function activate(key) {
  key = key.trim().toUpperCase();
  const data = await api('/api/license/check', { method: 'POST', body: JSON.stringify({ key }) });
  if (!data.valid) throw new Error('Clé invalide ou expirée');
  save({ key, plan: data.plan, exp: data.exp, checkedAt: Date.now() });
  return data;
}

/** Revalide la licence en ligne (au plus une fois par jour). Hors-ligne : on garde l'état local. */
export async function refresh() {
  document.body.classList.toggle('is-pro', isPro());
  if (PERSONAL || !lic.key || !navigator.onLine) return;
  if (Date.now() - lic.checkedAt < 24 * 3600e3) return;
  try {
    const data = await api('/api/license/check', { method: 'POST', body: JSON.stringify({ key: lic.key }) });
    if (data.valid) save({ plan: data.plan, exp: data.exp, checkedAt: Date.now() });
    else if (data.reason === 'revoked' || data.reason === 'unknown') save({ key: null, plan: null, exp: null });
  } catch { /* serveur injoignable : on garde la licence locale */ }
}

export function signOut() { save({ key: null, plan: null, exp: null, checkedAt: 0 }); }
