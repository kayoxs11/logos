// LOGOS com banco local (PGlite), sem conta Supabase. SOMENTE desenvolvimento.
import { join } from 'node:path';
import { root, serve } from './server.mjs';
import { createLocalSupabase } from '../tests/support/local-supabase.mjs';

const port = Number(process.env.PORT ?? 5174);
const origin = `http://localhost:${port}`;
const local = await createLocalSupabase({
  dataDir: join(root, '.local-db'),
  onRecovery: (email, link) => console.log(`\nRecuperação de senha para ${email}:\n${link}\n`),
});
await serve({ port, handler: local.handler, config: { supabaseUrl: origin, supabaseKey: 'local', realtime: false, local: true } });
console.log(`LOGOS (banco local) em ${origin}\nOs dados ficam em .local-db; apague a pasta para recomeçar.`);
