import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLocalDatabase } from '../scripts/local-db.js';
import { GRADE_ROSTER } from '../src/grade-roster.js';
import { parseQueueWorkbook, createQueueImportSql, importWork } from '../scripts/prepare-queue-import.js';
import { hashToken } from '../src/auth.js';
import worker from '../src/index.js';

const origin = 'https://ohp.example';
function workbook() {
  const data = { 'Студенты': GRADE_ROSTER.map(([nick, id], i) => ({ [`A${i + 4}`]: 'Иванов Иван Иванович', [`B${i + 4}`]: '@' + nick, [`D${i + 4}`]: id })), 'Обзор': [] };
  for (const [title, people] of [
    ['Основы программирования', [['demo_user_02', 'Не указана'], ['demo_user_22', 'ЛР-3'], ['demo_user_16', 'ЛР-2']]],
    ['АиСД', [['demo_user_02', '2'], ['demo_user_16', 'lb 3 + test 3']]],
    ['Дискретная математика', [['demo_user_02', 'ДЗ-2']]],
    ['Математический анализ', []], ['Линейная алгебра', []], ['ИСРПО', []]
  ]) {
    data[title] = [{ D4: 'TELEGRAM', E4: 'РАБОТА', G4: 'СТАТУС' }, ...people.map(([nick, work], i) => ({
      [`A${i + 5}`]: String(i + 1), [`B${i + 5}`]: String(i), [`C${i + 5}`]: 'Иванов Иван Иванович',
      [`D${i + 5}`]: '@' + nick, [`E${i + 5}`]: work, [`G${i + 5}`]: 'Ожидает'
    }))];
    data['Обзор'].push({ A5: title, B5: String(people.length) });
  }
  return data;
}
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ohp-queue-import-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'test.sqlite');
}

test('импорт сверяет подтверждённые ники/ИСУ, состав и порядок; неоднозначные работы сохраняются буквально', () => {
  const entries = parseQueueWorkbook(workbook());
  assert.deepEqual(entries.map(e => e.queueId), ['op', 'op', 'op', 'algorithms', 'algorithms', 'discrete']);
  assert.deepEqual(importWork('lab. 3'), { workType: 'lab', labNumber: 3, workDetails: '' });
  assert.deepEqual(importWork('lb 3 + test 3'), { workType: 'lab', labNumber: 3, workDetails: 'lb 3 + test 3' });
  assert.deepEqual(importWork('2'), { workType: 'other', labNumber: null, workDetails: '2' });
  assert.equal(importWork('Не указана').workType, 'other');
  for (const corrupt of [
    data => { data['Студенты'][0].D4 = '999999'; },
    data => { data['Основы программирования'][1].D5 = '@outsider'; },
    data => { data['Основы программирования'][2].D6 = '@demo_user_02'; },
    data => { data['Основы программирования'][2].A6 = '3'; },
    data => { data['Обзор'][0].B5 = '9'; },
    data => { data['ИСРПО'].push({ G5: 'Ожидает' }); }
  ]) {
    const data = workbook(); corrupt(data); assert.throws(() => parseQueueWorkbook(data));
  }
});

test('миграция сохраняет историю, аудит, сессии и AUTOINCREMENT; повторное открытие не повторяет миграцию', async t => {
  const path = temp(t), old = new DatabaseSync(path);
  for (const name of ['0001_telegram_auth.sql', '0002_queues.sql', '0003_grade_sync.sql']) old.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  old.exec(`INSERT INTO users VALUES ('1', 'demo_user_16', 'Иван', 'Иванов', '2000-01-01', 1, 1);
    INSERT INTO sessions VALUES ('session-hash', '1', 1, 9999999999);
    INSERT INTO queue_entries (id,queue_id,telegram_id,work_type,lab_number,status,created_at) VALUES (3,'op','1','lab',2,'completed',1);
    INSERT INTO grade_completions VALUES (3,'op-m3103','123456','["lab:2"]',2,'old-run');
    INSERT INTO queue_entries (id,queue_id,telegram_id,work_type,lab_number,created_at) VALUES (50,'op','1','lab',3,1);
    DELETE FROM queue_entries WHERE id = 50;`);
  const before = old.prepare('SELECT * FROM grade_completions').all(); old.close();
  let db = openLocalDatabase(path);
  assert.deepEqual((await db.prepare('SELECT * FROM grade_completions').all()).results, before);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM sessions').first()).n, 1);
  await db.prepare("INSERT INTO queue_entries (queue_id,telegram_id,work_type,lab_number,created_at) VALUES ('op','1','lab',3,1)").run();
  assert.equal((await db.prepare("SELECT id FROM queue_entries WHERE status='waiting'").first()).id, 51);
  db.close(); db = openLocalDatabase(path);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM queue_entries').first()).n, 2);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM grade_completions').first()).n, 1);
  db.close();
});

test('импорт виден до регистрации, сохраняет FIFO и историю, повтор не возвращает сданные записи', async t => {
  const path = temp(t), db = openLocalDatabase(path); t.after(() => db.close());
  await db.prepare("INSERT INTO users VALUES ('1','demo_user_16','Профиль','Пользователя','2000-01-01',1,1)").run();
  await db.prepare("INSERT INTO users VALUES ('2','demo_user_22','Другой','Профиль','2000-01-01',1,1)").run();
  await db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').bind(await hashToken('1'.repeat(48)), '1', 1, 9999999999).run();
  await db.prepare("INSERT INTO queue_entries (queue_id,telegram_id,work_type,lab_number,created_at) VALUES ('op','2','lab',3,1)").run();
  const raw = new DatabaseSync(path); t.after(() => raw.close());
  const entries = parseQueueWorkbook(workbook()), sql = createQueueImportSql(entries);
  const apply = () => {
    raw.exec('BEGIN IMMEDIATE');
    try { raw.exec(sql); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; }
  };
  apply();
  const call = (path, body, authenticated = true) => worker.fetch(new Request(origin + path, {
    method: body === undefined ? 'GET' : 'POST', headers: { origin, 'content-type': 'application/json', ...(authenticated ? { cookie: '__Host-ohp_session=' + '1'.repeat(48) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  }), { DB: db });
  const detail = await call('/api/queues/op').then(r => r.json());
  assert.deepEqual(detail.entries.map(e => e.telegramUsername.toLowerCase()), ['demo_user_02', 'demo_user_22', 'demo_user_16']);
  assert.equal(detail.entries[0].chance, null);
  assert.equal(detail.entries[2].mine, true);
  const algorithms = await call('/api/queues/algorithms').then(r => r.json());
  assert.equal(algorithms.entries[0].workDetails, '2');
  assert.equal(algorithms.entries[1].workDetails, 'lb 3 + test 3');
  const mine = await call('/api/queues/mine').then(r => r.json());
  assert.equal(mine.entries.find(e => e.queueId === 'op').position, 3);
  assert.equal((await call('/api/queues/op/join', { workType: 'lab', labNumber: 4 })).status, 409);
  assert.equal((await call('/api/queues/op', undefined, false)).status, 401);
  const payload = JSON.stringify(detail);
  for (const field of ['birth_date', 'telegram_id', 'import_key', '2000-01-01']) assert.ok(!payload.includes(field));
  await call(`/api/queues/op/entries/${detail.entries[0].id}/complete`, {});
  const snapshot = raw.prepare('SELECT * FROM queue_entries ORDER BY id').all();
  apply();
  assert.deepEqual(raw.prepare('SELECT * FROM queue_entries ORDER BY id').all(), snapshot);
  assert.equal(raw.prepare('SELECT count(*) AS n FROM users').get().n, 2);
  assert.equal(raw.prepare('SELECT count(*) AS n FROM queue_import_batches').get().n, 1);
  assert.equal(raw.prepare('SELECT status FROM queue_entries WHERE id=1').get().status, 'left');
  assert.deepEqual(raw.prepare('PRAGMA foreign_key_check').all(), []);
});
