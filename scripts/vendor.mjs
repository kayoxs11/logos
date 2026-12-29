// Copia para public/vendor as únicas dependências do navegador (versões do package-lock).
import { copyFile, mkdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const out = new URL('public/vendor/', root);
await mkdir(out, { recursive: true });
const files = {
  'supabase.js': '@supabase/supabase-js/dist/umd/supabase.js',
  'literata.woff2': '@fontsource-variable/literata/files/literata-latin-standard-normal.woff2',
  'literata-italic.woff2': '@fontsource-variable/literata/files/literata-latin-wght-italic.woff2',
  'instrument-sans.woff2': '@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2',
  'OFL-literata.txt': '@fontsource-variable/literata/LICENSE',
  'OFL-instrument-sans.txt': '@fontsource-variable/instrument-sans/LICENSE',
};
for (const [name, source] of Object.entries(files)) {
  await copyFile(new URL(`node_modules/${source}`, root), new URL(name, out));
  console.log(`public/vendor/${name}`);
}
console.log('Rode "npm run licenses" para atualizar os avisos de licença.');
