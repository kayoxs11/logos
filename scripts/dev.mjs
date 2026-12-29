import { outdatedDatabase, outdatedWarning, publicConfig, serve } from './server.mjs';

const port = Number(process.env.PORT ?? 5173);
const config = publicConfig();
await serve({ port, config });
console.log(`LOGOS em http://localhost:${port}`);
if (!config.supabaseUrl || !config.supabaseKey) {
  console.log('Supabase não configurado: copie .env.example para .env, ou use "npm run dev:local" para testar sem conta.');
} else if (await outdatedDatabase(config)) console.warn(outdatedWarning);
