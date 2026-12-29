// Emula a parte da API do Supabase que o LOGOS usa (Auth, RPC e Storage) sobre
// um Postgres real com as migrations do projeto. Só para desenvolvimento e
// testes: não envia e-mails, não limita tentativas e não deve ser publicado.
import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { asUser, createDatabase, openSession, rpc } from './db.mjs';

const b64 = (value) => Buffer.from(value).toString('base64url');
const hash = (password, salt = randomBytes(16).toString('hex')) => `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
const matches = (password, stored) => {
  const [salt, digest] = stored.split(':');
  return timingSafeEqual(Buffer.from(digest, 'hex'), scryptSync(password, salt, 32));
};
class HttpError extends Error {
  constructor(status, code, message = code) { super(message); this.status = status; this.code = code; }
}

export async function createLocalSupabase({ dataDir, until, onRecovery = () => {} } = {}) {
  if (dataDir) await mkdir(dataDir, { recursive: true });
  const db = await createDatabase(dataDir ? join(dataDir, 'pg') : undefined, { until });
  const secret = randomBytes(32);
  const refresh = new Map(); const codes = new Map(); const memory = new Map();
  if (dataDir) await mkdir(join(dataDir, 'images'), { recursive: true });
  const store = {
    file: (path) => join(dataDir, 'images', path.replace('/', '__')),
    put: (path, body) => (dataDir ? writeFile(store.file(path), body) : memory.set(path, body)),
    get: (path) => (dataDir ? readFile(store.file(path)).catch(() => null) : memory.get(path) ?? null),
    del: (path) => (dataDir ? unlink(store.file(path)).catch(() => {}) : memory.delete(path)),
  };

  const userJson = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email,
    email_confirmed_at: u.created_at, user_metadata: u.raw_user_meta_data, app_metadata: { provider: 'email' }, created_at: u.created_at });
  const session = async (u, amr = [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }], sid) => {
    if (!u) throw new HttpError(400, 'refresh_token_not_found');
    sid ??= await openSession(db, u.id);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const body = `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify({ sub: u.id, role: 'authenticated', email: u.email, exp, amr, session_id: sid }))}`;
    const token = randomUUID();
    refresh.set(token, { id: u.id, amr, sid });
    return { access_token: `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`, token_type: 'bearer',
      expires_in: 3600, expires_at: exp, refresh_token: token, user: userJson(u) };
  };
  const identify = (req) => {
    const [h, p, s] = (req.headers.authorization ?? '').replace(/^Bearer /, '').split('.');
    if (!s) return null;
    const good = createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
    const claims = good === s ? JSON.parse(Buffer.from(p, 'base64url').toString()) : null;
    if (!claims || claims.exp * 1000 < Date.now()) throw new HttpError(401, 'bad_jwt', 'JWT expired');
    return claims;
  };
  const alive = async (sid) => Boolean(sid) && (await db.query('select 1 from auth.sessions where id=$1', [sid])).rows.length === 1;
  const byId = async (id) => (await db.query('select * from auth.users where id=$1', [id])).rows[0];
  const byEmail = async (email) => (await db.query('select * from auth.users where email=lower($1)', [email ?? ''])).rows[0];
  const checkPassword = (p) => { if ((p ?? '').length < 8) throw new HttpError(422, 'weak_password'); };

  async function auth(path, query, body, req) {
    switch (`${req.method} ${path}`) {
      case 'POST signup': {
        checkPassword(body.password);
        if (await byEmail(body.email)) throw new HttpError(422, 'user_already_exists');
        const { rows } = await db.query(
          'insert into auth.users (email, encrypted_password, raw_user_meta_data) values (lower($1), $2, $3) returning *',
          [body.email, hash(body.password), JSON.stringify(body.data ?? {})]);
        return session(rows[0]);
      }
      case 'POST token': {
        const type = query.get('grant_type');
        if (type === 'password') {
          const u = await byEmail(body.email);
          if (!u || !matches(body.password, u.encrypted_password)) throw new HttpError(400, 'invalid_credentials');
          return session(u);
        }
        if (type === 'refresh_token') {
          const old = refresh.get(body.refresh_token);
          if (!old || !await alive(old.sid)) throw new HttpError(400, 'refresh_token_not_found');
          // token já usado: alguém tem uma cópia. A sessão inteira cai, como no Supabase
          if (old.used) { await db.query('delete from auth.sessions where id=$1', [old.sid]); throw new HttpError(400, 'refresh_token_already_used'); }
          old.used = true;
          return session(await byId(old.id), old.amr, old.sid);
        }
        const entry = codes.get(body.auth_code);
        codes.delete(body.auth_code);
        const challenge = createHash('sha256').update(body.code_verifier ?? '').digest('base64url');
        if (!entry || (entry.challenge !== challenge && entry.challenge !== body.code_verifier)) throw new HttpError(400, 'flow_state_not_found');
        return session(await byId(entry.id), [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) }]);
      }
      case 'POST recover': {
        const u = await byEmail(body.email);
        if (u) {
          const code = randomUUID();
          codes.set(code, { id: u.id, challenge: body.code_challenge });
          const link = new URL(query.get('redirect_to'));
          link.searchParams.set('code', code);
          onRecovery(u.email, link.href);
        }
        return {};
      }
      case 'POST logout': {
        const c = identify(req); const scope = query.get('scope');
        if (!await alive(c?.session_id)) throw new HttpError(403, 'session_not_found');
        await db.query(`delete from auth.sessions where user_id=$1 and ($2 = 'global' or (id = $3) = ($2 = 'local'))`, [c.sub, scope, c.session_id]);
        return null;
      }
      case 'GET user': case 'PUT user': {
        const c = identify(req);
        if (!await alive(c?.session_id)) throw new HttpError(403, 'session_not_found');
        const u = await byId(c.sub);
        if (req.method === 'PUT' && body.password) {
          checkPassword(body.password);
          // equivale a "Require current password": dispensa só quem entrou por link
          if (c.amr.every((a) => a.method === 'password') && !matches(body.current_password ?? '', u.encrypted_password)) throw new HttpError(400, 'current_password_invalid');
          await db.query('delete from auth.sessions where user_id=$1 and id<>$2', [u.id, c.session_id]);
          await db.query('update auth.users set encrypted_password=$2 where id=$1', [u.id, hash(body.password)]);
        }
        return userJson(u);
      }
      default: throw new HttpError(404, 'not_found');
    }
  }

  async function storage(path, raw, req, res) {
    const open = path.match(/^object\/public\/images\/([\w-]+\/[\w.-]+)$/);
    if (open) {
      const body = await store.get(open[1]);
      if (!body) throw new HttpError(404, 'not_found');
      res.writeHead(200, { 'content-type': 'image/webp', 'x-content-type-options': 'nosniff' }).end(body);
      return undefined;
    }
    const claims = identify(req) ?? undefined; const user = claims?.sub;
    if (req.method === 'POST' && path === 'object/list/images') {
      const { prefix, limit } = JSON.parse(raw);
      const { rows } = await asUser(db, user, (tx) => tx.query(`select id, substr(name, length($1) + 2) as name from storage.objects where bucket_id='images' and starts_with(name, $1 || '/') limit $2`, [prefix, limit]), claims);
      return rows;
    }
    const target = path.match(/^object\/images\/([\w-]+\/[\w.-]+)$/)?.[1];
    if (req.method === 'POST' && target) {
      await asUser(db, user, (tx) => tx.query(`insert into storage.objects (bucket_id, name) values ('images', $1)`, [target]), claims);
      // o corpo é multipart; o arquivo é a parte com content-type de imagem
      const start = raw.indexOf('\r\n\r\n', raw.indexOf('Content-Type: image/')) + 4;
      const boundary = req.headers['content-type'].split('boundary=')[1];
      await store.put(target, raw.subarray(start, raw.indexOf(`\r\n--${boundary}`, start)));
      return { Key: `images/${target}` };
    }
    if (req.method === 'DELETE' && path === 'object/images') {
      const { rows } = await asUser(db, user, async (tx) => { await tx.query(`select set_config('storage.allow_delete_query', 'true', true)`); return tx.query(
        `delete from storage.objects where bucket_id='images' and name = any($1) returning name`, [JSON.parse(raw).prefixes]); }, claims);
      await Promise.all(rows.map((r) => store.del(r.name)));
      return rows;
    }
    throw new HttpError(404, 'not_found');
  }

  async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const [, area, path] = url.pathname.match(/^\/(auth|rest|storage)\/v1\/(.+)$/) ?? [];
    if (!area) return false;
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks);
      let out;
      if (area === 'storage') {
        out = await storage(path, raw, req, res);
        if (out === undefined) return true;
      } else {
        const body = raw.length ? JSON.parse(raw) : {};
        if (area === 'auth') out = await auth(path, url.searchParams, body, req);
        else if (path.startsWith('rpc/')) { const claims = identify(req); out = await rpc(db, claims?.sub, path.slice(4), body, claims ?? undefined); }
        else throw new HttpError(404, 'not_found');
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out ?? null));
    } catch (raw) {
      // função inexistente: o PostgREST responde 404 com código próprio
      const error = area === 'rest' && raw.code === '42883' && raw.message.startsWith('function public.')
        ? new HttpError(404, 'PGRST202', `Could not find the ${raw.message.replace(' does not exist', '')} in the schema cache`) : raw;
      const status = error.status ?? 400;
      const extra = area === 'auth' ? { error_code: error.code, msg: error.message } : { details: error.detail ?? null, hint: null };
      res.writeHead(status, { 'content-type': 'application/json', 'x-sb-error-code': String(error.code ?? '') })
        .end(JSON.stringify({ code: error.code, message: error.message, ...extra }));
    }
    return true;
  }
  return { db, handler, close: () => db.close() };
}
