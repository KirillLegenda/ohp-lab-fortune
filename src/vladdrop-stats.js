import { CASES } from '../public/vladdrop-core.js';
import { HttpError, json, readJson, requireSameOrigin } from './http.js';
const cases = new Set(CASES.map(item => item.id));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function handleDropStats(request, env) {
  if (!['GET', 'POST'].includes(request.method)) return json({ error: 'Метод не поддерживается.' }, 405, { allow: 'GET, POST' });
  if (!env.DB) throw new HttpError(503, 'Общий счётчик временно недоступен.');
  if (request.method === 'POST') {
    requireSameOrigin(request);
    const input = await readJson(request, 512);
    if (!input || typeof input.id !== 'string' || !uuid.test(input.id) || !cases.has(input.caseId)) throw new HttpError(400, 'Некорректная крутка.');
    await env.DB.prepare('INSERT OR IGNORE INTO vladdrop_spins (id, case_id) VALUES (?, ?)').bind(input.id.toLowerCase(), input.caseId).run();
  }
  const stats = await env.DB.prepare('SELECT total, started_at FROM vladdrop_stats WHERE id = 1').first();
  if (!stats) throw new HttpError(503, 'Общий счётчик временно недоступен.');
  return json({ total: stats.total, startedAt: new Date(stats.started_at * 1000).toISOString() });
}
