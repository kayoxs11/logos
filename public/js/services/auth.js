import { client, rpc } from './client.js';
import { AppError, toAppError } from '../lib/errors.js';

const run = async (promise) => {
  const { data, error } = await promise;
  if (error) throw toAppError(error);
  return data;
};
const returnTo = (flow) => `${location.origin}${location.pathname}?fluxo=${flow}`;

export const normalizeUsername = (value) => value.trim().toLowerCase().replace(/^@/, '');
export const validUsername = (value) => /^[a-z0-9_.]{3,24}$/.test(value);

/** Devolve true se a conta já entrou; false se falta confirmar o e-mail. */
export async function signUp({ full_name, username, email, password, translation, goal_metric, goal_target }) {
  const name = normalizeUsername(username);
  if (!validUsername(name)) throw new AppError('invalid_username');
  if (!await rpc('username_available', { p_username: name })) throw new AppError('username_taken');
  const data = await run(client.auth.signUp({
    email: email.trim(), password,
    options: {
      emailRedirectTo: returnTo('confirmacao'),
      data: { full_name: full_name.trim(), username: name, translation, goal_metric, goal_target: String(goal_target),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    },
  }));
  // com confirmação ativa, o Supabase devolve um usuário sem identidades se o e-mail já existe
  if (data.user && data.user.identities?.length === 0) throw new AppError('user_already_exists');
  return Boolean(data.session);
}
export const signIn = (email, password) => run(client.auth.signInWithPassword({ email: email.trim(), password }));
export const signOut = () => client.auth.signOut({ scope: 'local' });
export const requestPasswordReset = (email) => run(client.auth.resetPasswordForEmail(email.trim(), { redirectTo: returnTo('recuperacao') }));
export const updatePassword = (password) => run(client.auth.updateUser({ password }));
export const updateEmail = (email) => run(client.auth.updateUser({ email: email.trim() }, { emailRedirectTo: returnTo('confirmacao') }));
export const currentSession = async () => (await client.auth.getSession()).data.session;
export const onAuthChange = (callback) => client.auth.onAuthStateChange((event, session) => { setTimeout(() => callback(event, session)); });
