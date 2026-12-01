import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { openLocalDatabase } from '../scripts/local-db.js';
import { hashToken } from '../src/auth.js';
import { QUEUE_USERNAMES, canUseQueues } from '../src/access.js';
import { estimatedOpDate, moscowDate } from '../src/queues.js';
import { predict } from '../src/prediction.js';

const origin = 'https://ohp.example';
const lab = { workType: 'lab', labNumber: 4, workDetails: '' };
async function fixture(t) {
  const db = openLocalDatabase(); t.after(() => db.close());
  const usernames = [...QUEUE_USERNAMES, 'outsider'];
  const users = [];
  for (const [index, username] of usernames.entries()) {
    const token = String(index + 1).padStart(48, '0');
    const id = String(100001 + index);
    await db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, username, 'Иван', 'Иванов', '2006-03-14', 1, 1).run();
    await db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').bind(await hashToken(token), id, 1, 9999999999).run();
    users.push({ id, username, token });
  }
  const env = { DB: db };
  const call = (path, { user = 0, body, method = body === undefined ? 'GET' : 'POST', headers = {} } = {}) => worker.fetch(new Request(origin + path, {
    method, headers: { origin, 'content-type': 'application/json', ...(user === null ? {} : { cookie: `__Host-ohp_session=${users[user].token}` }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  }), env);
  const join = (user = 0, body = lab, queue = 'op') => call(`/api/queues/${queue}/join`, { user, body });
  const detail = (queue = 'op', user = 0) => call(`/api/queues/${queue}`, { user }).then(r => r.json());
  return { db, users, call, join, detail };
}

test('даты: строго будущая среда, 7 мест за неделю, московская полночь', () => {
  const cases = [
    ['2026-11-17T20:59:59Z', '2026-11-18'],
    ['2026-11-17T21:00:00Z', '2026-11-25'],
    ['2026-11-18T20:59:59Z', '2026-11-25'],
    ['2026-11-18T21:00:00Z', '2026-11-25'],
    ['2026-11-24T12:00:00Z', '2026-11-25'],
    ['2026-11-25T00:00:00Z', '2026-12-02']
  ];
  for (const [now, expected] of cases) {
    assert.equal(estimatedOpDate(1, new Date(now)), expected);
    assert.equal(estimatedOpDate(7, new Date(now)), expected);
  }
  assert.equal(estimatedOpDate(8, new Date('2026-11-18T12:00:00Z')), '2026-12-02');
  assert.equal(estimatedOpDate(14, new Date('2026-11-18T12:00:00Z')), '2026-12-02');
  assert.equal(estimatedOpDate(15, new Date('2026-11-18T12:00:00Z')), '2026-12-09');
  assert.equal(moscowDate(new Date('2026-11-17T21:01:00Z')), '2026-11-18');
});

test('все 22 ника без учёта регистра допускаются, прочие и гости не получают данные или действия', async t => {
  const f = await fixture(t);
  assert.equal(QUEUE_USERNAMES.size, 22);
  assert.ok(canUseQueues({ telegram_username: 'demo_user_16' }));
  assert.ok(canUseQueues({ telegram_username: 'demo_user_03' }));
  assert.equal(canUseQueues({ telegram_username: 'somebody' }), false);
  for (const user of [null, 22]) {
    for (const [path, body] of [['/api/queues', undefined], ['/api/queues/op', undefined], ['/api/queues/op/join', { ...lab, telegramUsername: 'demo_user_16' }], ['/api/queues', { title: 'Защита', eventDate: '2099-01-01' }]]) {
      assert.equal((await f.call(path, { user, body })).status, user === null ? 401 : 403);
    }
  }
  const session = await f.call('/api/auth/session').then(r => r.json());
  assert.deepEqual(session.user.permissions, { queues: true, manageQueues: true });
  const outsider = await f.call('/api/auth/session', { user: 22 }).then(r => r.json());
  assert.deepEqual(outsider.user.permissions, { queues: false, manageQueues: false });
  assert.equal((await f.call('/api/predict', { user: null, body: { firstName: 'Иван', lastName: 'Иванов', birthDate: '2006-03-14', examDate: '2026-11-23', labNumber: 4 } })).status, 200);
});

test('три предметные очереди существуют, FIFO и шансы ОП совпадают с оракулом, ДР не выдаётся', async t => {
  const f = await fixture(t);
  const list = await f.call('/api/queues').then(r => r.json());
  assert.deepEqual(list.queues.map(q => q.id), ['op', 'discrete', 'algorithms']);
  for (let i = 0; i < 8; i++) assert.equal((await f.join(i)).status, 200);
  const data = await f.detail();
  assert.equal(data.entries.length, 8);
  assert.deepEqual(data.entries.map(e => e.position), [1,2,3,4,5,6,7,8]);
  assert.equal(data.entries[0].mine, true);
  assert.equal(data.entries[1].mine, false);
  assert.equal(data.entries[0].telegramUsername, f.users[0].username);
  assert.equal(data.entries[0].examDate, estimatedOpDate(1));
  assert.equal(data.entries[7].examDate, estimatedOpDate(8));
  const prediction = await predict({ firstName: 'Иван', lastName: 'Иванов', birthDate: '2006-03-14', examDate: data.entries[7].examDate, labNumber: 4 });
  assert.equal(data.entries[7].chance, prediction.percent);
  assert.ok(!JSON.stringify(data).includes('birth'));
  assert.ok(!JSON.stringify(data).includes('telegram_id'));
  assert.ok(!JSON.stringify(data).includes('2006-03-14'));
  assert.equal((await f.join(0, lab, 'discrete')).status, 200);
  assert.equal((await f.detail('discrete')).entries[0].chance, null);
});

test('одновременная повторная запись блокируется SQL; выход и повторная запись ставят в конец', async t => {
  const f = await fixture(t);
  const replies = await Promise.all([f.join(), f.join()]);
  assert.deepEqual(replies.map(r => r.status).sort(), [200,409]);
  await f.join(1);
  assert.equal((await f.call('/api/queues/op/leave', { body: {}, user: 0 })).status, 200);
  assert.equal((await f.call('/api/queues/op/leave', { body: {}, user: 0 })).status, 409);
  await f.join(0);
  const data = await f.detail();
  assert.equal(data.entries[0].telegramUsername, f.users[1].username);
  assert.equal(data.entries[1].telegramUsername, f.users[0].username);
});

test('любой участник отмечает сдачу; следующая запись и её прогноз сдвигаются', async t => {
  const f = await fixture(t);
  for (let i = 0; i < 8; i++) await f.join(i);
  const before = await f.detail();
  const id = before.entries[0].id;
  assert.equal((await f.call(`/api/queues/discrete/entries/${id}/complete`, { user: 1, body: {} })).status, 409);
  assert.equal((await f.call(`/api/queues/op/entries/${id}/complete`, { user: 1, body: {} })).status, 200);
  assert.equal((await f.call(`/api/queues/op/entries/${id}/complete`, { user: 1, body: {} })).status, 409);
  const after = await f.detail();
  assert.equal(after.entries.length, 7);
  assert.equal(after.entries[6].examDate, before.entries[0].examDate);
  assert.notEqual(after.entries[6].examDate, before.entries[7].examDate);
  assert.equal((await f.db.prepare('SELECT status FROM queue_entries WHERE id = ?').bind(id).first()).status, 'completed');
});

test('ОП: ДЗ и тест занимают место, но не получают шанс лабораторной; пасхалки сохраняются', async t => {
  const f = await fixture(t);
  await f.join(0, { workType: 'homework', workDetails: 'ДЗ №2 по указателям' });
  await f.join(1, { workType: 'test', workDetails: 'Тест по lifetime' });
  await f.db.prepare("UPDATE users SET first_name = 'Сергей', last_name = 'Влад', birth_date = '2000-01-02' WHERE telegram_id = ?").bind(f.users[2].id).run();
  await f.join(2);
  await f.db.prepare("UPDATE users SET first_name = 'Матвей' WHERE telegram_id = ?").bind(f.users[3].id).run();
  await f.join(3);
  const data = await f.detail();
  assert.equal(data.entries[0].chance, null);
  assert.equal(data.entries[1].chance, null);
  assert.ok(data.entries[0].examDate);
  assert.equal(data.entries[2].chance, 100);
  assert.equal(data.entries[3].chance, 100);
});

test('мероприятия: имя+дата уникальны без регистра и лишних пробелов, включая гонку запросов', async t => {
  const f = await fixture(t);
  const event = { title: 'Защита проекта', eventDate: '2099-01-01' };
  const responses = await Promise.all([
    f.call('/api/queues', { user: 0, body: event }),
    f.call('/api/queues', { user: 1, body: { ...event, title: '  ЗАЩИТА   ПРОЕКТА  ' } })
  ]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201,409]);
  const created = await responses.find(r => r.status === 201).json();
  assert.equal((await f.call('/api/queues', { body: { ...event, eventDate: '2099-01-02' } })).status, 201);
  assert.equal((await f.join(0, lab, created.queue.id)).status, 200);
  const detail = await f.detail(created.queue.id);
  assert.equal(detail.entries[0].chance, null);
  assert.equal(detail.entries[0].examDate, '2099-01-01');
  assert.equal((await f.call(`/api/queues/${created.queue.id}`, { user: 1, method: 'DELETE' })).status, 200);
  assert.equal((await f.call(`/api/queues/${created.queue.id}`)).status, 404);
  assert.equal((await f.join(1, lab, created.queue.id)).status, 404);
  assert.equal((await f.call('/api/queues', { body: event })).status, 201);
  assert.equal((await f.call('/api/queues/op', { method: 'DELETE' })).status, 400);
});

test('валидация, методы и CSRF защищают очередь и мероприятия', async t => {
  const f = await fixture(t);
  for (const body of [null, { workType: 'unknown' }, { ...lab, labNumber: 0 }, { ...lab, labNumber: true }, { ...lab, labNumber: 100 }, { workType: 'homework', workDetails: '' }, { workType: 'other', workDetails: 'x'.repeat(241) }]) {
    assert.equal((await f.join(0, body)).status, 400);
  }
  for (const body of [{ title: 'X', eventDate: '2099-01-01' }, { title: 'Название', eventDate: '2020-01-01' }, { title: 'Название', eventDate: '2099-02-30' }]) {
    assert.equal((await f.call('/api/queues', { body })).status, 400);
  }
  assert.equal((await f.call('/api/queues/op/join', { body: lab, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await f.call('/api/queues/op/join')).status, 405);
  assert.equal((await f.call('/api/queues/unknown')).status, 404);
  assert.equal((await f.call('/api/queues', { method: 'DELETE' })).status, 405);
  assert.equal((await f.detail()).entries.length, 0);
});

test('прошедшее мероприятие закрыто для записи, но участник может выйти', async t => {
  const f = await fixture(t);
  const event = await f.call('/api/queues', { body: { title: 'Завершённое мероприятие', eventDate: '2099-01-01' } }).then(r => r.json());
  await f.join(0, lab, event.queue.id);
  await f.db.prepare("UPDATE queues SET event_date = '2020-01-01' WHERE id = ?").bind(event.queue.id).run();
  assert.equal((await f.join(1, lab, event.queue.id)).status, 409);
  assert.equal((await f.call(`/api/queues/${event.queue.id}/leave`, { body: {} })).status, 200);
});

test('мои очереди: только записи владельца с правильными местами, датами и шансами', async t => {
  const f = await fixture(t);
  await f.join(1, { ...lab, workDetails: 'ЧУЖАЯ РАБОТА' });
  await f.join(0);
  await f.join(0, { workType: 'homework', workDetails: 'ДЗ №2' }, 'discrete');
  const event = await f.call('/api/queues', { body: { title: 'Защита проекта', eventDate: '2099-01-01' } }).then(r => r.json());
  await f.join(0, { workType: 'test', workDetails: 'Защита тестов' }, event.queue.id);
  const response = await f.call('/api/queues/mine?telegram_id=' + f.users[1].id);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const data = await response.json();
  assert.equal(data.entries.length, 3);
  const op = data.entries.find(entry => entry.queueId === 'op');
  assert.equal(op.position, 2); assert.equal(op.total, 2);
  assert.equal(op.queueTitle, 'Основы программирования');
  const fromQueue = (await f.detail()).entries.find(entry => entry.mine);
  assert.equal(op.examDate, fromQueue.examDate);
  assert.equal(op.chance, fromQueue.chance);
  assert.equal(op.workLabel, fromQueue.workLabel);
  assert.equal(data.entries.find(entry => entry.queueId === 'discrete').examDate, null);
  assert.equal(data.entries.find(entry => entry.queueId === event.queue.id).examDate, '2099-01-01');
  assert.ok(!JSON.stringify(data).includes('ЧУЖАЯ РАБОТА'));
  assert.ok(!JSON.stringify(data).includes('birth'));
  assert.ok(!JSON.stringify(data).includes('telegram_id'));
  assert.ok(!JSON.stringify(data).includes('2006-03-14'));
  assert.ok(!JSON.stringify(data).includes('token'));
  const other = await f.call('/api/queues/mine', { user: 1 }).then(r => r.json());
  assert.equal(other.entries.length, 1);
  assert.equal(other.entries[0].position, 1);
});

test('мои очереди обновляются после движения, выхода, сдачи и закрытия мероприятия', async t => {
  const f = await fixture(t);
  for (let i = 1; i <= 7; i++) await f.join(i);
  await f.join(0);
  const before = await f.call('/api/queues/mine').then(r => r.json());
  assert.equal(before.entries[0].position, 8);
  const firstId = (await f.detail()).entries[0].id;
  await f.call(`/api/queues/op/entries/${firstId}/complete`, { body: {} });
  const moved = await f.call('/api/queues/mine').then(r => r.json());
  assert.equal(moved.entries[0].position, 7);
  assert.notEqual(moved.entries[0].examDate, before.entries[0].examDate);
  const fromQueue = (await f.detail()).entries.find(entry => entry.mine);
  assert.equal(moved.entries[0].chance, fromQueue.chance);
  await f.call('/api/queues/op/leave', { body: {} });
  assert.deepEqual((await f.call('/api/queues/mine').then(r => r.json())).entries, []);
  await f.join(0);
  const ownId = (await f.detail()).entries.find(entry => entry.mine).id;
  await f.call(`/api/queues/op/entries/${ownId}/complete`, { user: 1, body: {} });
  assert.deepEqual((await f.call('/api/queues/mine').then(r => r.json())).entries, []);
  const event = await f.call('/api/queues', { body: { title: 'Мероприятие', eventDate: '2099-01-01' } }).then(r => r.json());
  await f.join(0, lab, event.queue.id);
  await f.call(`/api/queues/${event.queue.id}`, { method: 'DELETE' });
  assert.deepEqual((await f.call('/api/queues/mine').then(r => r.json())).entries, []);
});

test('мои очереди: ближайшие даты первыми, неизвестные и прошедшие отдельно; доступ защищён', async t => {
  const f = await fixture(t);
  for (const date of ['2099-02-01', '2099-01-01', '2099-03-01']) {
    const event = await f.call('/api/queues', { body: { title: 'Мероприятие ' + date, eventDate: date } }).then(r => r.json());
    await f.join(0, lab, event.queue.id);
    if (date === '2099-03-01') await f.db.prepare("UPDATE queues SET event_date = '2020-01-01' WHERE id = ?").bind(event.queue.id).run();
  }
  await f.join(0, lab, 'algorithms');
  const mine = await f.call('/api/queues/mine').then(r => r.json());
  assert.deepEqual(mine.entries.map(entry => entry.examDate), ['2099-01-01', '2099-02-01', null, '2020-01-01']);
  assert.equal(mine.entries.at(-1).isPast, true);
  assert.equal((await f.call('/api/queues/mine', { user: null })).status, 401);
  assert.equal((await f.call('/api/queues/mine', { user: 22 })).status, 403);
  assert.equal((await f.call('/api/queues/mine', { body: {} })).status, 405);
});
