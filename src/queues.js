import { moscowDate, estimatedOpDate } from './dates.js';
import { gradeSyncStatus } from './grade-sync.js';
import { findSession } from './auth.js';
import { canUseQueues, isQueueAdmin } from './access.js';
import { predict, validDate } from './prediction.js';
import { HttpError, json, readJson, requireSameOrigin } from './http.js';

const WORK_TYPES = new Set(['lab', 'homework', 'test', 'other']);
const WORK_LABELS = { lab: 'Лабораторная', homework: 'Домашнее задание', test: 'Тест', other: 'Другое' };
const nowSeconds = () => Math.floor(Date.now() / 1000);
export { moscowDate, estimatedOpDate } from './dates.js';
const cleanText = value => typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/gu, ' ') : '';
export const normalizeQueueTitle = value => cleanText(value).toLowerCase();
export function validateEvent(raw, now = new Date()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'Заполни название и дату мероприятия.');
  const title = cleanText(raw.title);
  if (title.length < 2 || title.length > 100 || /[\p{Cc}\p{Cf}]/u.test(title)) {
    throw new HttpError(400, 'Название мероприятия: от 2 до 100 символов.');
  }
  if (!validDate(raw.eventDate, 2000, 2100) || raw.eventDate < moscowDate(now)) {
    throw new HttpError(400, 'Укажи существующую дату мероприятия, не раньше сегодняшнего дня.');
  }
  return { title, normalizedTitle: normalizeQueueTitle(title), eventDate: raw.eventDate };
}
export function validateWork(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !WORK_TYPES.has(raw.workType)) {
    throw new HttpError(400, 'Выбери, что сдаёшь: лабораторную, ДЗ, тест или другое.');
  }
  const workDetails = cleanText(raw.workDetails);
  if (workDetails.length > 240 || /[\p{Cc}\p{Cf}]/u.test(workDetails)) throw new HttpError(400, 'Описание работы: до 240 символов.');
  let labNumber = null;
  if (raw.workType === 'lab') {
    if (!['number', 'string'].includes(typeof raw.labNumber) || !/^\d{1,2}$/.test(String(raw.labNumber).trim())) {
      throw new HttpError(400, 'Номер лабораторной должен быть от 1 до 99.');
    }
    labNumber = Number(raw.labNumber);
    if (labNumber < 1 || labNumber > 99) throw new HttpError(400, 'Номер лабораторной должен быть от 1 до 99.');
  } else if (!workDetails) throw new HttpError(400, 'Уточни, какое ДЗ, тест или другую работу сдаёшь.');
  return { workType: raw.workType, labNumber, workDetails };
}
function isUniqueError(error) {
  return /UNIQUE constraint failed/i.test(String(error.message) + ' ' + String(error.cause?.message));
}
async function requireMember(request, env) {
  const user = await findSession(request, env);
  if (!user) throw new HttpError(401, 'Войди через Telegram, чтобы открыть очереди.');
  if (!canUseQueues(user)) throw new HttpError(403, 'Твой Telegram-аккаунт не входит в список участников очередей.');
  return user;
}
function queueView(row) {
  return { id: row.id, kind: row.kind, subject: row.subject, title: row.title, eventDate: row.event_date || null, count: row.count };
}
async function activeQueue(env, id) {
  const row = await env.DB.prepare('SELECT * FROM queues WHERE id = ? AND archived_at IS NULL').bind(id).first();
  if (!row) throw new HttpError(404, 'Эта очередь не найдена или уже закрыта.');
  return row;
}
async function forecast(row, queue, position, now, profile = row) {
  const examDate = queue.subject === 'op' ? estimatedOpDate(position, now) : (queue.event_date || null);
  const workLabel = WORK_LABELS[row.work_type] + (row.work_type === 'lab' ? ` №${row.lab_number}` : '');
  const chancePending = queue.subject === 'op' && row.work_type === 'lab' && !profile.birth_date;
  const chance = queue.subject === 'op' && row.work_type === 'lab' && profile.birth_date
    ? (await predict({ firstName: profile.first_name, lastName: profile.last_name, birthDate: profile.birth_date, examDate, labNumber: row.lab_number })).percent
    : null;
  return { workLabel, examDate, chance, chancePending };
}
async function myQueues(env, user, now = new Date()) {
  // Only the session owner is selected. Query parameters and body data cannot choose another user.
  const { results } = await env.DB.prepare(`SELECT e.*, q.title AS queue_title, q.kind, q.subject, q.event_date,
    (SELECT count(*) FROM queue_entries p WHERE p.queue_id = e.queue_id AND p.status = 'waiting' AND p.id <= e.id) AS position,
    (SELECT count(*) FROM queue_entries p WHERE p.queue_id = e.queue_id AND p.status = 'waiting') AS total
    FROM queue_entries e JOIN queues q ON q.id = e.queue_id
    WHERE e.telegram_id = ? AND e.status = 'waiting' AND q.archived_at IS NULL`).bind(user.telegram_id).all();
  const today = moscowDate(now);
  const entries = await Promise.all(results.map(async row => ({
    id: row.id, queueId: row.queue_id, queueTitle: row.queue_title, kind: row.kind, subject: row.subject,
    position: row.position, total: row.total, workType: row.work_type, labNumber: row.lab_number, workDetails: row.work_details,
    ...await forecast(row, row, row.position, now, user),
    isPast: Boolean(row.event_date && row.event_date < today)
  })));
  entries.sort((a, b) => Number(a.isPast) - Number(b.isPast) ||
    (a.examDate || '9999-12-31').localeCompare(b.examDate || '9999-12-31') ||
    a.queueTitle.localeCompare(b.queueTitle, 'ru') || a.id - b.id);
  return { entries };
}
async function detail(env, queue, user, now = new Date()) {
  // A single ordered snapshot defines positions and predictions. Never expose birth dates or Telegram IDs.
  const { results } = await env.DB.prepare(`SELECT e.*, coalesce(u.telegram_username, e.imported_username) AS telegram_username,
    coalesce(u.first_name, e.imported_first_name) AS first_name, coalesce(u.last_name, e.imported_last_name) AS last_name, u.birth_date
    FROM queue_entries e LEFT JOIN users u ON e.telegram_id = u.telegram_id
    WHERE e.queue_id = ? AND e.status = 'waiting' ORDER BY e.id`).bind(queue.id).all();
  const entries = await Promise.all(results.map(async (row, index) => {
    const position = index + 1;
    return {
      id: row.id, position, firstName: row.first_name, lastName: row.last_name,
      telegramUsername: row.telegram_username, workType: row.work_type, labNumber: row.lab_number,
      workDetails: row.work_details, ...await forecast(row, queue, position, now), mine: row.telegram_id === user.telegram_id
    };
  }));
  return { queue: queueView({ ...queue, count: entries.length }), entries,
    canManage: isQueueAdmin(user), schedule: queue.subject === 'op'
      ? { capacity: 7, weekday: 'среда', nextDate: estimatedOpDate(1, now), timezone: 'Europe/Moscow' } : null };
}

export async function handleQueues(request, env, path) {
  const user = await requireMember(request, env);
  if (!env.DB) throw new HttpError(503, 'Очереди временно недоступны.');
  const now = nowSeconds();
  if (path === '/api/queues/grade-sync') {
    if (request.method !== 'GET') return json({ error: 'Используйте GET.' }, 405, { allow: 'GET' });
    return json(await gradeSyncStatus(env));
  }
  if (path === '/api/queues/mine') {
    if (request.method !== 'GET') return json({ error: 'Используйте GET.' }, 405, { allow: 'GET' });
    return json(await myQueues(env, user));
  }
  if (path === '/api/queues') {
    if (request.method === 'GET') {
      const { results } = await env.DB.prepare(`SELECT q.*, (SELECT count(*) FROM queue_entries e WHERE e.queue_id = q.id AND e.status = 'waiting') AS count
        FROM queues q WHERE q.archived_at IS NULL
        ORDER BY CASE q.id WHEN 'op' THEN 0 WHEN 'discrete' THEN 1 WHEN 'algorithms' THEN 2 ELSE 3 END, q.event_date, q.created_at, q.id`).all();
      return json({ queues: results.map(queueView), canManage: isQueueAdmin(user), today: moscowDate() });
    }
    if (request.method !== 'POST') return json({ error: 'Используйте GET или POST.' }, 405, { allow: 'GET, POST' });
    requireSameOrigin(request);
    if (!isQueueAdmin(user)) throw new HttpError(403, 'Создание очередей недоступно.');
    const event = validateEvent(await readJson(request));
    const id = crypto.randomUUID();
    try {
      const result = await env.DB.prepare(`INSERT INTO queues (id, kind, title, normalized_title, event_date, created_by, created_at)
        SELECT ?, 'event', ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM queues WHERE kind = 'event' AND archived_at IS NULL) < 100`)
        .bind(id, event.title, event.normalizedTitle, event.eventDate, user.telegram_id, now).run();
      if (!result.meta.changes) throw new HttpError(409, 'Уже создано 100 очередей мероприятий. Сначала закрой ненужные.');
    } catch (error) {
      if (isUniqueError(error)) throw new HttpError(409, 'Очередь с таким названием и датой уже существует.');
      throw error;
    }
    return json({ queue: queueView(await activeQueue(env, id)) }, 201);
  }
  const match = path.match(/^\/api\/queues\/([a-z0-9-]{1,64})(?:\/(join|leave|entries\/(\d+)\/complete))?$/);
  if (!match) throw new HttpError(404, 'Метод очереди не найден.');
  const [, id, action, entryId] = match;
  const queue = await activeQueue(env, id);
  if (!action && request.method === 'GET') return json(await detail(env, queue, user));
  if (!action && request.method === 'DELETE') {
    requireSameOrigin(request);
    if (!isQueueAdmin(user)) throw new HttpError(403, 'Закрытие очередей недоступно.');
    if (queue.kind !== 'event') throw new HttpError(400, 'Предметные очереди нельзя закрывать.');
    await env.DB.prepare('UPDATE queues SET archived_at = ? WHERE id = ? AND archived_at IS NULL').bind(now, id).run();
    return json({ ok: true });
  }
  if (action && request.method === 'POST') {
    requireSameOrigin(request);
    if (action === 'join') {
      if (queue.event_date && queue.event_date < moscowDate()) throw new HttpError(409, 'Мероприятие уже прошло. Запись закрыта.');
      const work = validateWork(await readJson(request));
      const reserved = await env.DB.prepare(`SELECT id FROM queue_entries WHERE queue_id = ? AND status = 'waiting'
        AND imported_username = ?`).bind(id, user.telegram_username.toLowerCase()).first();
      if (reserved) throw new HttpError(409, 'Ты уже стоишь в этой очереди. Сначала выйди, если хочешь записаться заново.');
      try {
        const result = await env.DB.prepare(`INSERT INTO queue_entries (queue_id, telegram_id, work_type, lab_number, work_details, created_at)
          SELECT ?, ?, ?, ?, ?, ? FROM queues WHERE id = ? AND archived_at IS NULL`)
          .bind(id, user.telegram_id, work.workType, work.labNumber, work.workDetails, now, id).run();
        if (!result.meta.changes) throw new HttpError(404, 'Очередь уже закрыта.');
      } catch (error) {
        if (isUniqueError(error)) throw new HttpError(409, 'Ты уже стоишь в этой очереди. Сначала выйди, если хочешь записаться заново.');
        throw error;
      }
    } else if (action === 'leave') {
      const result = await env.DB.prepare(`UPDATE queue_entries SET status = 'left', finished_at = ? WHERE queue_id = ? AND telegram_id = ? AND status = 'waiting'`)
        .bind(now, id, user.telegram_id).run();
      if (!result.meta.changes) throw new HttpError(409, 'Тебя уже нет в этой очереди. Обнови список.');
    } else {
      if (!isQueueAdmin(user)) throw new HttpError(403, 'Отметка сдачи недоступна.');
      const result = await env.DB.prepare(`UPDATE queue_entries SET status = 'completed', finished_at = ? WHERE id = ? AND queue_id = ? AND status = 'waiting'`)
        .bind(now, entryId, id).run();
      if (!result.meta.changes) throw new HttpError(409, 'Эта запись уже завершена. Обнови список.');
    }
    return json({ ok: true });
  }
  return json({ error: 'Метод не поддерживается.' }, 405, { allow: action ? 'POST' : 'GET, DELETE' });
}
