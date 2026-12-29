// Estado mínimo compartilhado: quem está usando e os dados de referência.
import { api } from './services/api.js';

const listeners = new Set();
let reference;
export const store = { me: null };

export function setMe(me) { store.me = me; listeners.forEach((fn) => fn(me)); return me; }
export const refreshMe = async () => setMe(await api.me());
export const onMe = (fn) => { listeners.add(fn); };
export const getReference = () => {
  reference ??= api.reference().catch((error) => { reference = undefined; throw error; });
  return reference;
};
