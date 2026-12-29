import { client, rpc } from './client.js';
import { AppError, toAppError } from '../lib/errors.js';

// códigos do Supabase Auth que têm outro sentido, ou nenhum, nas mensagens do LOGOS
const authCodes = { AuthSessionMissingError: 'not_authenticated', session_not_found: 'not_authenticated', refresh_token_not_found: 'not_authenticated', refresh_token_already_used: 'not_authenticated',
  current_password_invalid: 'wrong_password', current_password_required: 'wrong_password' };
const run = async (promise) => {
  const { data, error } = await promise;
  const known = error && (authCodes[error.code] ?? authCodes[error.name]);
  if (error) throw known ? new AppError(known) : toAppError(error);
  return data;
};
const returnTo = (flow) => `${location.origin}${location.pathname}?fluxo=${flow}`;

export const normalizeUsername = (value) => value.trim().toLowerCase().replace(/^@/, '');
export const validUsername = (value) => /^[a-z0-9_.]{3,24}$/.test(value);

/** Devolve true se a conta já entrou; false se falta confirmar o e-mail. */
export async function signUp({ full_name, username, email, password, translation, goal_metric, goal_target, accepted }) {
  const name = normalizeUsername(username);
  if (!validUsername(name)) throw new AppError('invalid_username');
  if (!await rpc('username_available', { p_username: name })) throw new AppError('username_taken');
  const data = await run(client.auth.signUp({
    email: email.trim(), password,
    options: {
      emailRedirectTo: returnTo('confirmacao'),
      data: { full_name: full_name.trim(), username: name, translation, accepted, goal_metric, goal_target: String(goal_target),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    },
  }));
  // com confirmação ativa, o Supabase devolve um usuário sem identidades se o e-mail já existe
  if (data.user && data.user.identities?.length === 0) throw new AppError('user_already_exists');
  return Boolean(data.session);
}
export const signIn = (email, password) => run(client.auth.signInWithPassword({ email: email.trim(), password }));
/** Confirma a senha de quem já entrou. O novo token registra o horário, que o servidor confere. */
export async function confirmPassword(password) {
  const session = await currentSession();
  if (!session) throw new AppError('not_authenticated');
  const { error } = await client.auth.signInWithPassword({ email: session.user.email, password });
  if (error) throw error.code === 'invalid_credentials' ? new AppError('wrong_password') : toAppError(error);
  // o login criou outra sessão: encerra a anterior, para que uma cópia dela não sobreviva
  await client.auth.admin.signOut(session.access_token, 'local').catch(() => {});
}
export const signOut = () => client.auth.signOut({ scope: 'local' });
export const signOutEverywhere = () => run(client.auth.signOut({ scope: 'global' }));
export const requestPasswordReset = (email) => run(client.auth.resetPasswordForEmail(email.trim(), { redirectTo: returnTo('recuperacao') }));
/** `current` só fica de fora no link de recuperação, que já prova o acesso ao e-mail. */
export async function updatePassword(password, current) {
  if (current !== undefined) await confirmPassword(current);
  await run(client.auth.updateUser(current === undefined ? { password } : { password, current_password: current }));
  await client.auth.signOut({ scope: 'others' });
}
export async function updateEmail(email, current) {
  await confirmPassword(current);
  await run(client.auth.updateUser({ email: email.trim() }, { emailRedirectTo: returnTo('confirmacao') }));
}
export const currentSession = async () => (await client.auth.getSession()).data.session;
export const onAuthChange = (callback) => client.auth.onAuthStateChange((event, session) => { setTimeout(() => callback(event, session)); });
