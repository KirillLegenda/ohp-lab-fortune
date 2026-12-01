import { predict, ValidationError } from './prediction.js';
import { handleAuth, handleTelegram } from './auth.js';
import { HttpError, json, readJson } from './http.js';
import { handleQueues } from './queues.js';
import { runAllGradeSyncs } from './grade-sync.js';
import { handleDropStats } from './vladdrop-stats.js';
import { handleCommunity } from './vladdrop-community.js';
import { runDropReminders } from './vladdrop-reminders.js';

export default {
  async scheduled(controller, env) {
    if (controller.cron === '0 17 * * *') return runDropReminders(env, { now: new Date(controller.scheduledTime) });
    await runAllGradeSyncs(env, { now: new Date(controller.scheduledTime) });
  },
  async fetch(request, env = {}) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/health') {
        return request.method === 'GET'
          ? json({ ok: true, version: '1' })
          : json({ error: 'Метод не поддерживается.' }, 405, { allow: 'GET' });
      }
      if (url.pathname.startsWith('/api/auth/')) return await handleAuth(request, env, url.pathname);
      if (url.pathname === '/api/vladdrop/spins') return await handleDropStats(request, env);
      if (url.pathname.startsWith('/api/vladdrop/')) return await handleCommunity(request, env, url.pathname);
      if (url.pathname === '/api/queues' || url.pathname.startsWith('/api/queues/')) return await handleQueues(request, env, url.pathname);
      if (url.pathname === '/api/telegram/webhook') return await handleTelegram(request, env);
      if (url.pathname === '/api/predict') {
        if (request.method !== 'POST') {
          return json({ error: 'Используйте POST для расчёта.' }, 405, { allow: 'POST' });
        }
        return json(await predict(await readJson(request)));
      }
      if (url.pathname.startsWith('/api/')) return json({ error: 'Метод API не найден.' }, 404);
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Not Found', { status: 404 });
    } catch (error) {
      if (error instanceof ValidationError) return json({ error: error.message }, 400);
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      // Never log request bodies, Telegram tokens or database rows with personal data.
      return json({ error: 'Не удалось обработать запрос. Попробуй позже.' }, 500);
    }
  }
};
