import { normalizeName, validDate, ValidationError } from './prediction.js';
import { HttpError, json, readJson, requireSameOrigin } from './http.js';
import { permissionsFor } from './access.js';
import { handleReminderUpdate } from './vladdrop-reminders.js';

const ATTEMPT_TTL = 10 * 60;
const SESSION_TTL = 30 * 24 * 60 * 60;
const encoder = new TextEncoder();
const seconds = () => Math.floor(Date.now() / 1000);
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
export const hashToken = async value => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(24)));
const tokenPattern = /^[a-f0-9]{48}$/;

function cookieName(request, purpose) {
  return `${new URL(request.url).protocol === 'https:' ? '__Host-' : ''}ohp_${purpose}`;
}
function cookieValue(request, purpose) {
  const prefix = cookieName(request, purpose) + '=';
  return (request.headers.get('cookie') || '').split(';').map(part => part.trim())
    .find(part => part.startsWith(prefix))?.slice(prefix.length) || '';
}
function cookie(request, purpose, value, age) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${cookieName(request, purpose)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
}
function withCookies(response, values) {
  for (const value of values) response.headers.append('set-cookie', value);
  return response;
}
function configured(env) {
  return Boolean(env.DB && env.TELEGRAM_BOT_TOKEN && /^[a-zA-Z0-9_-]{32,256}$/.test(env.TELEGRAM_WEBHOOK_SECRET || '') &&
    /^[a-zA-Z0-9_]{5,32}$/.test(env.TELEGRAM_BOT_USERNAME || ''));
}
function requireConfigured(env) {
  if (!configured(env)) throw new HttpError(503, 'Вход через Telegram пока не подключён. Попробуй позже.');
}

export function validateProfile(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('Заполни профиль.');
  const pattern = /^[\p{L}\p{M}](?:[\p{L}\p{M}'’\- ]*[\p{L}\p{M}])?$/u;
  for (const [key, label] of [['firstName', 'Имя'], ['lastName', 'Фамилия']]) {
    const name = normalizeName(raw[key]);
    if (!name || name.length > 60 || !pattern.test(name)) throw new ValidationError(`${label}: только буквы, до 60 символов.`);
  }
  const today = new Date().toISOString().slice(0, 10);
  if (!validDate(raw.birthDate, 1900, 2100) || raw.birthDate > today) {
    throw new ValidationError('Укажи существующую дату рождения, которая уже наступила.');
  }
  const telegramUsername = typeof raw.telegramUsername === 'string'
    ? raw.telegramUsername.trim().replace(/^@/, '').toLowerCase() : '';
  if (!/^[a-z][a-z0-9_]{3,31}$/.test(telegramUsername)) {
    throw new ValidationError('Укажи Telegram-ник: 4–32 латинских символа, цифры или _, начинается с буквы.');
  }
  const displayName = key => raw[key].normalize('NFC').trim().replace(/\s+/gu, ' ');
  return { firstName: displayName('firstName'), lastName: displayName('lastName'), birthDate: raw.birthDate, telegramUsername };
}
function userView(row) {
  return { firstName: row.first_name, lastName: row.last_name, birthDate: row.birth_date, telegramUsername: row.telegram_username, permissions: permissionsFor(row) };
}
export async function findSession(request, env) {
  const token = cookieValue(request, 'session');
  if (!env.DB || !tokenPattern.test(token)) return null;
  return env.DB.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.telegram_id = s.telegram_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).bind(await hashToken(token), seconds()).first();
}
async function findAttempt(request, env) {
  const browserToken = cookieValue(request, 'auth');
  if (!tokenPattern.test(browserToken)) return null;
  return env.DB.prepare('SELECT * FROM auth_challenges WHERE browser_hash = ?')
    .bind(await hashToken(browserToken)).first();
}

export async function handleAuth(request, env, path) {
  if (path === '/api/auth/session' && request.method === 'GET') {
    const user = await findSession(request, env);
    const attempt = configured(env) && !user ? await findAttempt(request, env) : null;
    const pending = attempt && attempt.expires_at > seconds() && ['pending', 'approved'].includes(attempt.status)
      ? { expiresAt: attempt.expires_at * 1000 } : null;
    return json({ enabled: configured(env), user: user ? userView(user) : null, pending });
  }
  if (path === '/api/auth/status' && request.method === 'GET') {
    requireConfigured(env);
    const attempt = await findAttempt(request, env);
    const status = !attempt || attempt.expires_at <= seconds() ? 'expired' : attempt.status;
    return json({ status });
  }
  const postPaths = ['/api/auth/start', '/api/auth/complete', '/api/auth/cancel', '/api/auth/logout'];
  if (!postPaths.includes(path)) {
    if (['/api/auth/session', '/api/auth/status'].includes(path)) return json({ error: 'Используйте GET.' }, 405, { allow: 'GET' });
    return json({ error: 'Метод API не найден.' }, 404);
  }
  if (request.method !== 'POST') return json({ error: 'Используйте POST.' }, 405, { allow: 'POST' });
  requireSameOrigin(request);
  requireConfigured(env);
  const now = seconds();

  if (path === '/api/auth/start') {
    const profile = validateProfile(await readJson(request));
    const ip = request.headers.get('cf-connecting-ip');
    if (ip) {
      const key = await hashToken(`${env.TELEGRAM_WEBHOOK_SECRET}:auth:${ip}`);
      const bucket = await env.DB.prepare(`INSERT INTO auth_rate_limits (key_hash, hits, expires_at) VALUES (?, 1, ?)
        ON CONFLICT(key_hash) DO UPDATE SET
          hits = CASE WHEN expires_at <= ? THEN 1 ELSE hits + 1 END,
          expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END
        RETURNING hits`).bind(key, now + ATTEMPT_TTL, now, now).first();
      if (bucket.hits > 30) throw new HttpError(429, 'Слишком много попыток входа. Попробуй через 10 минут.');
    }
    const prior = await findAttempt(request, env);
    if (prior && prior.created_at > now - 10) throw new HttpError(429, 'Подожди 10 секунд перед повторным запросом.');
    const linkToken = randomToken();
    const browserToken = randomToken();
    const existing = cookieValue(request, 'auth');
    // Cleanup uses indexed expiry columns. Raw link/session tokens never enter D1.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM auth_challenges WHERE expires_at <= ? OR browser_hash = ?')
        .bind(now, await hashToken(existing)),
      env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
      env.DB.prepare('DELETE FROM auth_rate_limits WHERE expires_at <= ?').bind(now),
      env.DB.prepare(`INSERT INTO auth_challenges
        (token_hash, browser_hash, expected_username, first_name, last_name, birth_date, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(await hashToken(linkToken), await hashToken(browserToken),
          profile.telegramUsername, profile.firstName, profile.lastName, profile.birthDate, now, now + ATTEMPT_TTL)
    ]);
    return withCookies(json({
      status: 'pending', expiresAt: (now + ATTEMPT_TTL) * 1000,
      telegramUrl: `https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=${linkToken}`
    }), [cookie(request, 'auth', browserToken, ATTEMPT_TTL)]);
  }

  if (path === '/api/auth/cancel') {
    const token = cookieValue(request, 'auth');
    if (tokenPattern.test(token)) await env.DB.prepare('DELETE FROM auth_challenges WHERE browser_hash = ?').bind(await hashToken(token)).run();
    return withCookies(json({ ok: true }), [cookie(request, 'auth', '', 0)]);
  }
  if (path === '/api/auth/logout') {
    const token = cookieValue(request, 'session');
    if (tokenPattern.test(token)) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hashToken(token)).run();
    return withCookies(json({ ok: true }), [cookie(request, 'session', '', 0)]);
  }

  const attempt = await findAttempt(request, env);
  if (!attempt || attempt.expires_at <= now) throw new HttpError(410, 'Время подтверждения истекло. Начни вход заново.');
  if (attempt.status !== 'approved') throw new HttpError(409, 'Сначала подтверди вход в Telegram.');
  const sessionToken = randomToken();
  const sessionHash = await hashToken(sessionToken);
  // One atomic transaction: only one request may consume the confirmation.
  const results = await env.DB.batch([
    env.DB.prepare(`INSERT INTO users (telegram_id, telegram_username, first_name, last_name, birth_date, created_at, updated_at)
      SELECT telegram_id, telegram_username, first_name, last_name, birth_date, ?, ? FROM auth_challenges
      WHERE browser_hash = ? AND status = 'approved' AND expires_at > ?
      ON CONFLICT(telegram_id) DO UPDATE SET telegram_username = excluded.telegram_username,
        first_name = excluded.first_name, last_name = excluded.last_name,
        birth_date = excluded.birth_date, updated_at = excluded.updated_at`)
      .bind(now, now, attempt.browser_hash, now),
    env.DB.prepare(`INSERT INTO sessions (token_hash, telegram_id, created_at, expires_at)
      SELECT ?, telegram_id, ?, ? FROM auth_challenges
      WHERE browser_hash = ? AND status = 'approved' AND expires_at > ?`)
      .bind(sessionHash, now, now + SESSION_TTL, attempt.browser_hash, now),
    // Claim reserved places only from this approved Telegram identity, never from form input.
    env.DB.prepare(`UPDATE queue_entries SET telegram_id = ? WHERE telegram_id IS NULL AND imported_username = ?
      AND EXISTS (SELECT 1 FROM auth_challenges WHERE browser_hash = ? AND status = 'approved' AND expires_at > ?)
      AND NOT EXISTS (SELECT 1 FROM queue_entries existing WHERE existing.queue_id = queue_entries.queue_id
        AND existing.telegram_id = ? AND existing.status = 'waiting' AND queue_entries.status = 'waiting')`)
      .bind(attempt.telegram_id, attempt.telegram_username.toLowerCase(), attempt.browser_hash, now, attempt.telegram_id),
    env.DB.prepare(`UPDATE auth_challenges SET status = 'consumed', first_name = '', last_name = '', birth_date = '', expected_username = ''
      WHERE browser_hash = ? AND status = 'approved' AND expires_at > ?`).bind(attempt.browser_hash, now)
  ]);
  if (results[1].meta.changes !== 1) throw new HttpError(409, 'Подтверждение уже использовано. Начни вход заново.');
  const previousSession = cookieValue(request, 'session');
  if (tokenPattern.test(previousSession)) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hashToken(previousSession)).run();
  }
  return withCookies(json({ user: userView(attempt) }), [
    cookie(request, 'session', sessionToken, SESSION_TTL), cookie(request, 'auth', '', 0)
  ]);
}

async function secretMatches(actual, expected) {
  // Hash both strings to fixed length before comparing. No secret is logged.
  const a = await hashToken(actual || '');
  const b = await hashToken(expected);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
async function telegram(env, method, data) {
  // Fixed Telegram host: user input cannot redirect requests or expose the token.
  let response;
  try {
    response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data), signal: AbortSignal.timeout(8000)
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error('Telegram rejected request');
    return result.result;
  } catch { throw new HttpError(502, 'Telegram временно недоступен. Попробуй ещё раз.'); }
}
function privateUser(from, chat) {
  return from && !from.is_bot && Number.isSafeInteger(from.id) && from.id > 0 &&
    chat?.type === 'private' && chat.id === from.id;
}

export async function handleTelegram(request, env) {
  if (request.method !== 'POST') return json({ error: 'Используйте POST.' }, 405, { allow: 'POST' });
  requireConfigured(env);
  if (!await secretMatches(request.headers.get('x-telegram-bot-api-secret-token'), env.TELEGRAM_WEBHOOK_SECRET)) {
    throw new HttpError(403, 'Неверная подпись Telegram.');
  }
  const update = await readJson(request, 32768);
  if (!update || typeof update !== 'object') throw new HttpError(400, 'Некорректное обновление.');
  if (await handleReminderUpdate(update, env)) return json({ ok: true });
  const query = update.callback_query;
  const message = update.message;
  const start = message?.text?.match(/^\/start(?:@[a-zA-Z0-9_]+)?(?:\s+([a-f0-9]{48}))?\s*$/);
  const callback = typeof query?.data === 'string' && query.data.match(/^(approve|deny):([a-f0-9]{48})$/);
  if (!start && !callback) return json({ ok: true });
  const from = callback ? query.from : message.from;
  const chat = callback ? query.message?.chat : message.chat;
  if (!privateUser(from, chat)) return json({ ok: true });
  const reply = async text => callback
    // Acknowledgement may be too old on Telegram retries. It must not undo a
    // committed decision or make Telegram retry an already consumed update.
    ? telegram(env, 'answerCallbackQuery', { callback_query_id: query.id, text, show_alert: true }).catch(() => {})
    : telegram(env, 'sendMessage', { chat_id: chat.id, text });
  const linkToken = callback ? callback[2] : start[1];
  if (!linkToken) {
    await reply('OHP.EXE // Вход\nОткрой сайт и нажми «Войти через Telegram». Затем перейди по выданной ссылке и подтверди вход здесь.');
    return json({ ok: true });
  }
  const tokenHash = await hashToken(linkToken);
  const attempt = await env.DB.prepare('SELECT * FROM auth_challenges WHERE token_hash = ?').bind(tokenHash).first();
  const now = seconds();
  if (!attempt || attempt.expires_at <= now || attempt.status !== 'pending') {
    await reply('Этот запрос уже обработан или истёк. Начни вход на сайте заново.');
    return json({ ok: true });
  }
  if (!from.username || from.username.toLowerCase() !== attempt.expected_username) {
    await reply('Этот запрос создан для другого Telegram-ника. Проверь @username в профиле на сайте и начни вход заново.');
    return json({ ok: true });
  }
  if (start) {
    await telegram(env, 'sendMessage', {
      chat_id: chat.id,
      text: `OHP.EXE // Подтверждение входа\n\nПрофиль: ${attempt.first_name} ${attempt.last_name}\nДата рождения: ${attempt.birth_date.split('-').reverse().join('.')}\nTelegram: @${attempt.expected_username}\n\nПодтверждай, только если ты сам начал вход на сайте и данные верны. Этот вход откроет аккаунт в браузере, где создан запрос. Ссылка действует 10 минут.`,
      reply_markup: { inline_keyboard: [[
        { text: 'Да, это я. Войти', callback_data: `approve:${linkToken}` },
        { text: 'Это не я', callback_data: `deny:${linkToken}` }
      ]] }
    });
  } else {
    const approved = callback[1] === 'approve';
    const result = await env.DB.prepare(`UPDATE auth_challenges SET status = ?, telegram_id = ?, telegram_username = ?
      WHERE token_hash = ? AND status = 'pending' AND expires_at > ?`)
      .bind(approved ? 'approved' : 'denied', String(from.id), from.username, tokenHash, now).run();
    await reply(result.meta.changes === 1
      ? (approved ? 'Вход подтверждён. Вернись на сайт в тот же браузер.' : 'Вход отклонён.')
      : 'Этот запрос уже обработан.');
  }
  return json({ ok: true });
}
