import { toAppError } from '../lib/errors.js';

const config = window.LOGOS_CONFIG ?? {};
export const isConfigured = Boolean(config.supabaseUrl && config.supabaseKey);
/** Contato de privacidade, definido em LOGOS_PRIVACY_CONTACT. */
export const privacyContact = config.privacyContact || null;
export const isLocal = Boolean(config.local);

export const client = isConfigured
  ? window.supabase.createClient(config.supabaseUrl, config.supabaseKey, { auth: { flowType: 'pkce' } })
  : null;

/** Toda leitura e escrita passa por funções do banco, que validam e autorizam. */
export async function rpc(name, args) {
  const { data, error, status } = await client.rpc(name, args);
  if (error) throw toAppError(error, { operation: name, status });
  return data;
}

/** Avisa quando chega uma notificação; devolve a função que encerra a escuta. */
export function onNotification(userId, callback) {
  if (!config.realtime) return () => {};
  const channel = client.channel(`notifications:${userId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, callback)
    .subscribe();
  return () => client.removeChannel(channel);
}
