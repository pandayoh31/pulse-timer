// Stockage local (par appareil). Toutes les lectures/écritures sont protégées :
// mode privé, stockage bloqué, quota… l'app doit continuer à fonctionner.
const NS = 'pulse:';

export function get(key, fallback) {
  try {
    const raw = localStorage.getItem(NS + key);
    if (raw == null) return structuredClone(fallback);
    const val = JSON.parse(raw);
    if (fallback && typeof fallback === 'object' && !Array.isArray(fallback)) {
      return deepMerge(structuredClone(fallback), val);
    }
    return val;
  } catch {
    return structuredClone(fallback);
  }
}

export function set(key, value) {
  try { localStorage.setItem(NS + key, JSON.stringify(value)); } catch { /* ignore */ }
}

export function del(key) {
  try { localStorage.removeItem(NS + key); } catch { /* ignore */ }
}

function deepMerge(base, over) {
  if (!over || typeof over !== 'object') return base;
  for (const k of Object.keys(over)) {
    const b = base[k], o = over[k];
    if (b && typeof b === 'object' && !Array.isArray(b) && o && typeof o === 'object' && !Array.isArray(o)) {
      base[k] = deepMerge(b, o);
    } else {
      base[k] = o;
    }
  }
  return base;
}
