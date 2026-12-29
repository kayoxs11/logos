// Preferências de cookies: nada opcional é carregado antes de um "sim" explícito.
import { optionalServices } from '../services/optional.js';

const KEY = 'logos-cookies';
const signature = optionalServices.map((s) => s.id).sort().join(',');
const loaded = new Set();
export const categories = [['analytics', 'Análise de audiência'], ['marketing', 'Marketing e publicidade']]
  .filter(([id]) => optionalServices.some((s) => s.category === id));

/** A escolha salva; nula se não houve ou se a lista de serviços mudou desde então. */
export function preferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return saved?.services === signature ? saved.choices : null;
  } catch { return null; }
}
export const allowed = (category) => preferences()?.[category] === true;

function apply() {
  for (const service of optionalServices) if (allowed(service.category) && !loaded.has(service.id)) { loaded.add(service.id); service.load(); }
}
/** choices: { analytics: true|false, marketing: true|false } */
export function savePreferences(choices) {
  localStorage.setItem(KEY, JSON.stringify({ services: signature, at: new Date().toISOString(),
    choices: Object.fromEntries(categories.map(([id]) => [id, choices[id] === true])) }));
  const revoked = optionalServices.filter((s) => !allowed(s.category));
  revoked.forEach((s) => s.clear?.());
  // um script em execução só para de verdade com a página recarregada
  if (revoked.some((s) => loaded.has(s.id))) { location.reload(); return; }
  apply();
}
export const acceptAll = () => savePreferences(Object.fromEntries(categories.map(([id]) => [id, true])));
export const rejectAll = () => savePreferences({});
/** Devolve true se é preciso perguntar. */
export function startConsent() {
  if (!optionalServices.length) { localStorage.removeItem(KEY); return false; }
  apply();
  return !preferences();
}
