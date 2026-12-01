import { startServer } from './app';
import { bootstrap } from './bootstrap';
import { config } from './config';
import { migrate } from './migrate';
import { allSettings } from './settings';
import { startFastLoop, startWorker } from './worker';

if (process.env.AUTO_MIGRATE !== 'off') await migrate();
// Servidor novo: cria o administrador (ADMIN_EMAIL/ADMIN_PASSWORD) e o mundo base dos agentes, se faltarem.
if (process.env.AUTO_BOOTSTRAP !== 'off') await bootstrap();
const server = startServer();
console.log(`ONOOBI AGRO LOG ouvindo em http://localhost:${server.port}`);
if (config.workerEnabled) {
  const s = await allSettings();
  startWorker(Number(s.simulacao?.intervalo_ciclo_s ?? 5) * 1000);
} else if (process.env.FAST_LOOP !== 'off') {
  // Sem a simulação econômica, o pátio e o GPS continuam funcionando (tempo real).
  startFastLoop();
}
