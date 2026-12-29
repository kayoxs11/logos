// Gera dist/: arquivos estáticos prontos para qualquer hospedagem.
import { cp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inspectLegal } from './legal.mjs';
import { configScript, outdatedDatabase, outdatedWarning, publicConfig, root } from './server.mjs';

const config = publicConfig();
if (!config.supabaseUrl || !config.supabaseKey) {
  console.error('Defina SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY (veja .env.example).');
  process.exit(1);
}
const missing = (await inspectLegal()).filter((d) => d.placeholders.length || !d.registered || d.hash !== d.declared);
if (missing.length) console.warn(`ATENÇÃO: documentos legais incompletos (${missing.map((d) => d.kind).join(', ')}). Rode "npm run legal". Não abra o LOGOS ao público assim.`);
if (!config.privacyContact) console.warn('ATENÇÃO: LOGOS_PRIVACY_CONTACT não definido no .env.');
const dist = join(root, 'dist');
await rm(dist, { recursive: true, force: true });
await cp(join(root, 'public'), dist, { recursive: true });
await writeFile(join(dist, 'config.js'), configScript(config));
console.log('dist/ pronto para publicar.');
if (await outdatedDatabase(config)) console.warn(outdatedWarning);
