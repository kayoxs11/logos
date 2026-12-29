// Gera dist/: arquivos estáticos prontos para qualquer hospedagem.
import { cp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { configScript, publicConfig, root } from './server.mjs';

const config = publicConfig();
if (!config.supabaseUrl || !config.supabaseKey) {
  console.error('Defina SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY (veja .env.example).');
  process.exit(1);
}
const dist = join(root, 'dist');
await rm(dist, { recursive: true, force: true });
await cp(join(root, 'public'), dist, { recursive: true });
await writeFile(join(dist, 'config.js'), configScript(config));
console.log('dist/ pronto para publicar.');
