import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { openLocalDatabase } from '../scripts/local-db.js';
import { hashToken } from '../src/auth.js';

const origin = 'https://ohp.example';
const profile = { firstName: 'Иван', lastName: 'Иванов', birthDate: '2006-03-14', telegramUsername: '@ivanov' };
const telegramUser = { id: 123456789, username: 'Ivanov', is_bot: false };
const secret = 'a'.repeat(64);
function setup(t) {
  const db = openLocalDatabase();
  t.after(() => db.close());
  const env = { DB: db, TELEGRAM_BOT_TOKEN: 'test-token', TELEGRAM_BOT_USERNAME: 'ohp_test_bot', TELEGRAM_WEBHOOK_SECRET: secret };
  const jar = new Map();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/api.telegram.org\/bottest-token\//);
    calls.push({ method: url.split('/').at(-1), data: JSON.parse(options.body) });
    return Response.json({ ok: true, result: {} });
  });
  async function call(path, body, headers = {}) {
    const request = new Request(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, 'content-type': 'application/json', cookie: [...jar].map(([k,v]) => `${k}=${v}`).join('; '), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const res = await worker.fetch(request, env);
    for (const cookie of res.headers.getSetCookie()) {
      const [name, value] = cookie.split(';')[0].split('=');
      if (cookie.includes('Max-Age=0;') || !value) jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  }
  async function start(data = profile) {
    const response = await call('/api/auth/start', data);
    assert.equal(response.status, 200, await response.clone().text());
    const result = await response.json();
    const token = new URL(result.telegramUrl).searchParams.get('start');
    assert.match(token, /^[a-f0-9]{48}$/);
    return { token, response, result };
  }
  async function webhook(update, customSecret = secret) {
    return worker.fetch(new Request(origin + '/api/telegram/webhook', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': customSecret },
      body: JSON.stringify(update)
    }), env);
  }
  const message = (token, from = telegramUser) => webhook({ message: { from, chat: { type: 'private', id: from.id }, text: `/start ${token}` } });
  const confirm = (token, action = 'approve', from = telegramUser) => webhook({ callback_query: {
    id: 'test-callback', from, data: `${action}:${token}`, message: { chat: { type: 'private', id: from.id }, message_id: 1 }
  } });
  return { db, env, jar, calls, call, start, webhook, message, confirm };
}

test('вход доступен только после явного подтверждения в Telegram и в исходном браузере', async t => {
  const f = setup(t);
  const { token, response } = await f.start();
  const cookies = response.headers.getSetCookie();
  assert.ok(cookies.some(c => c.includes('__Host-ohp_auth=') && c.includes('HttpOnly') && c.includes('Secure') && c.includes('SameSite=Lax')));
  assert.equal((await f.call('/api/auth/session').then(r => r.json())).user, null);
  assert.equal((await f.call('/api/auth/complete', {})).status, 409);
  const row = await f.db.prepare('SELECT * FROM auth_challenges').first();
  assert.notEqual(row.token_hash, token);
  assert.notEqual(row.browser_hash, f.jar.get('__Host-ohp_auth'));
  assert.equal(row.token_hash, await hashToken(token));
  assert.equal((await f.message(token)).status, 200);
  assert.equal(f.calls.at(-1).method, 'sendMessage');
  assert.equal(f.calls.at(-1).data.reply_markup.inline_keyboard[0][0].callback_data, `approve:${token}`);
  assert.match(f.calls.at(-1).data.text, /Иван Иванов/);
  assert.equal((await f.call('/api/auth/status').then(r => r.json())).status, 'pending');
  await f.confirm(token);
  assert.equal((await f.call('/api/auth/status').then(r => r.json())).status, 'approved');
  const intruder = await worker.fetch(new Request(origin + '/api/auth/complete', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}'
  }), f.env);
  assert.equal(intruder.status, 410);
  const completed = await f.call('/api/auth/complete', {});
  assert.equal(completed.status, 200, await completed.clone().text());
  assert.equal((await completed.json()).user.telegramUsername, 'Ivanov');
  assert.ok(f.jar.has('__Host-ohp_session'));
  assert.ok(!f.jar.has('__Host-ohp_auth'));
  const session = await f.call('/api/auth/session').then(r => r.json());
  assert.equal(session.user.firstName, 'Иван');
  assert.equal(session.user.birthDate, profile.birthDate);
  const stored = await f.db.prepare('SELECT * FROM sessions').first();
  assert.notEqual(stored.token_hash, f.jar.get('__Host-ohp_session'));
  assert.equal((await f.call('/api/auth/complete', {})).status, 410);
  await f.confirm(token);
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM sessions').first()).n, 1);
  await f.call('/api/auth/logout', {});
  assert.equal((await f.call('/api/auth/session').then(r => r.json())).user, null);
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM sessions').first()).n, 0);
});

test('чужой username, поддельный webhook и групповой чат не подтверждают вход', async t => {
  const f = setup(t);
  const { token } = await f.start();
  const impostor = { ...telegramUser, id: 999, username: 'other_user' };
  await f.message(token, impostor);
  await f.confirm(token, 'approve', impostor);
  assert.equal((await f.call('/api/auth/status').then(r => r.json())).status, 'pending');
  assert.equal((await f.webhook({ callback_query: { data: `approve:${token}` } }, 'wrong')).status, 403);
  await f.webhook({ message: { text: `/start ${token}`, from: telegramUser, chat: { type: 'group', id: -123 } } });
  assert.equal((await f.call('/api/auth/status').then(r => r.json())).status, 'pending');
  assert.equal((await f.call('/api/auth/complete', {})).status, 409);
});

test('отказ, отмена и истечение срока не создают сессию', async t => {
  const f = setup(t);
  let { token } = await f.start();
  await f.confirm(token, 'deny');
  await f.confirm(token);
  assert.equal((await f.call('/api/auth/status').then(r => r.json())).status, 'denied');
  assert.equal((await f.call('/api/auth/complete', {})).status, 409);
  assert.equal((await f.call('/api/auth/cancel', {})).status, 200);
  assert.equal((await f.call('/api/auth/status').then(r => r.json())).status, 'expired');
  ({ token } = await f.start());
  await f.db.prepare('UPDATE auth_challenges SET expires_at = 0').run();
  await f.confirm(token);
  assert.equal((await f.call('/api/auth/complete', {})).status, 410);
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM users').first()).n, 0);
});

test('срок и отзыв сессии проверяются на сервере', async t => {
  const f = setup(t);
  const { token } = await f.start();
  await f.confirm(token);
  await f.call('/api/auth/complete', {});
  await f.db.prepare('UPDATE sessions SET expires_at = 0').run();
  assert.equal((await f.call('/api/auth/session').then(r => r.json())).user, null);
});

test('постоянный Telegram ID сохраняет аккаунт при смене username', async t => {
  const f = setup(t);
  let { token } = await f.start();
  await f.confirm(token);
  await f.call('/api/auth/complete', {});
  await f.call('/api/auth/logout', {});
  ({ token } = await f.start({ ...profile, firstName: 'Иоанн', telegramUsername: '@new_name' }));
  await f.confirm(token, 'approve', { ...telegramUser, username: 'new_name' });
  const completed = await f.call('/api/auth/complete', {}).then(r => r.json());
  assert.equal(completed.user.firstName, 'Иоанн');
  assert.equal(completed.user.telegramUsername, 'new_name');
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM users').first()).n, 1);
});

test('завершение одного подтверждения в параллельных запросах выдаёт только одну сессию', async t => {
  const f = setup(t);
  const { token } = await f.start();
  await f.confirm(token);
  const originalCookie = `__Host-ohp_auth=${f.jar.get('__Host-ohp_auth')}`;
  const responses = await Promise.all([1, 2].map(() => f.call('/api/auth/complete', {}, { cookie: originalCookie })));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM sessions').first()).n, 1);
});

test('API входа ограничивает Origin, методы, входные данные и частоту', async t => {
  const f = setup(t);
  assert.equal((await f.call('/api/auth/start', profile, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await f.call('/api/auth/logout', {}, { origin: '' })).status, 403);
  assert.equal((await f.call('/api/auth/start')).status, 405);
  assert.equal((await f.call('/api/auth/session', {})).status, 405);
  for (const invalid of [{ telegramUsername: '@' }, { telegramUsername: 'https://t.me/x' }, { firstName: '<script>' }, { birthDate: '2099-01-01' }, { birthDate: '2001-02-29' }]) {
    assert.equal((await f.call('/api/auth/start', { ...profile, ...invalid })).status, 400);
  }
  await f.start();
  assert.equal((await f.call('/api/auth/start', profile)).status, 429);
  f.jar.clear();
  for (let i = 0; i < 30; i++) {
    f.jar.clear();
    assert.equal((await f.call('/api/auth/start', profile, { 'cf-connecting-ip': '192.0.2.1' })).status, 200);
  }
  f.jar.clear();
  assert.equal((await f.call('/api/auth/start', profile, { 'cf-connecting-ip': '192.0.2.1' })).status, 429);
  const limit = await f.db.prepare('SELECT * FROM auth_rate_limits').first();
  assert.ok(!JSON.stringify(limit).includes('192.0.2.1'));
});

test('без бота и D1 нет фиктивного успешного входа; оракул доступен', async () => {
  const response = await worker.fetch(new Request(origin + '/api/auth/session'), {});
  assert.deepEqual(await response.json(), { enabled: false, user: null, pending: null });
  const start = await worker.fetch(new Request(origin + '/api/auth/start', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(profile)
  }), {});
  assert.equal(start.status, 503);
  const result = await worker.fetch(new Request(origin + '/api/predict', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...profile, examDate: '2026-11-23', labNumber: 4 })
  }), {});
  assert.equal(result.status, 200);
});

test('недоступный ответ на callback не отменяет подтверждение и не создаёт цикл повторов Telegram', async t => {
  const f = setup(t);
  const { token } = await f.start();
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: false, description: 'query is too old' }, { status: 400 }));
  assert.equal((await f.confirm(token)).status, 200);
  assert.equal((await f.call('/api/auth/status').then(r => r.json())).status, 'approved');
  assert.equal((await f.call('/api/auth/complete', {})).status, 200);
  assert.equal((await f.confirm(token)).status, 200);
});

test('место из таблицы привязывается только после подтверждённого Telegram-входа, без смены позиции', async t => {
  const f = setup(t), from = { ...telegramUser, username: 'DEMO_USER_02' };
  await f.db.prepare(`INSERT INTO queue_entries
    (queue_id,work_type,lab_number,created_at,import_key,imported_username,imported_first_name,imported_last_name)
    VALUES ('op','lab',3,1,'test-import','demo_user_02','Иван','Иванов')`).run();
  const { token } = await f.start({ ...profile, telegramUsername: '@demo_user_02' });
  assert.equal((await f.call('/api/auth/complete', {})).status, 409);
  assert.equal((await f.db.prepare('SELECT telegram_id FROM queue_entries').first()).telegram_id, null);
  await f.confirm(token, 'approve', from);
  assert.equal((await f.call('/api/auth/complete', {})).status, 200);
  const row = await f.db.prepare('SELECT * FROM queue_entries').first();
  assert.equal(row.id, 1); assert.equal(row.telegram_id, String(telegramUser.id));
  const mine = await f.call('/api/queues/mine').then(r => r.json());
  assert.equal(mine.entries.length, 1); assert.equal(mine.entries[0].position, 1);
  assert.equal(typeof mine.entries[0].chance, 'number');
  assert.equal((await f.call('/api/queues/op/join', { workType: 'lab', labNumber: 4 })).status, 409);
  assert.equal((await f.call('/api/queues/op/leave', {})).status, 200);
});
