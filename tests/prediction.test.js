import test from 'node:test';
import assert from 'node:assert/strict';
import { predict, validateInput, ValidationError } from '../src/prediction.js';
import worker from '../src/index.js';

const sample = { firstName: 'Иван', lastName: 'Иванов', birthDate: '2006-03-14', examDate: '2026-11-23', labNumber: 4 };
const api = (input, path = '/api/predict') => worker.fetch(new Request(`https://example.com${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
}), {});

test('V1 хеш и процент не изменились, новые тексты повторяются', async () => {
  const a = await predict(sample), b = await predict({ ...sample });
  assert.deepEqual(a, b);
  assert.equal(a.percent, 36);
  assert.equal(a.ticket, '9EDAC8ED');
  assert.match(a.description, /[.!?]/);
  assert.ok(a.description.length > 100);
  assert.match(a.meme.src, /^\/memes\/[a-z-]+\.webp$/);
  assert.equal(typeof a.bossQuote, 'string');
});

test('регистр, пробелы и формат номера не влияют', async () => {
  const a = await predict(sample);
  const b = await predict({ ...sample, firstName: '  ИВАН ', lastName: ' ИваНов ', labNumber: '04' });
  assert.deepEqual(a, b);
});

test('дата и номер лабы влияют на детерминированный хеш', async () => {
  const a = await predict(sample);
  const b = await predict({ ...sample, labNumber: 5 });
  const c = await predict({ ...sample, examDate: '2026-11-24' });
  assert.notEqual(a.ticket, b.ticket);
  assert.notEqual(a.ticket, c.ticket);
});

test('Матвей имеет гарантированные 100%, даже с другими датами', async () => {
  for (const firstName of ['Матвей', 'мАТВЕЙ', 'Matvey']) {
    const result = await predict({ ...sample, firstName });
    assert.equal(result.percent, 100);
    assert.equal(result.isMatvey, true);
    assert.match(result.verdict, /МАТВЕЙ/);
    assert.equal(result.fictitiousDops, 0);
    assert.deepEqual(result, await predict({ ...sample, firstName }));
  }
});

test('случайные другие студенты попадают в разные сценарии', async () => {
  const items = await Promise.all(Array.from({ length: 90 }, (_, i) => predict({ ...sample, lastName: `Иванов${i}` })) .map(async (promise) => {
    try { return await promise; } catch { return null; }
  }));
  // фамилии с цифрами должны отклоняться: защита валидации.
  assert.equal(items.filter(Boolean).length, 0);
  const variants = await Promise.all(['Иванов','Сидоров','Петров','Кузнецов','Попов','Орлов','Котов','Смирнов'].map(lastName => predict({ ...sample, lastName })));
  assert.ok(new Set(variants.map(x => x.description)).size >= 6);
  assert.ok(new Set(variants.map(x => x.verdict)).size >= 5);
});

test('ошибочные даты, пустое имя, неправильный номер лабы отклоняются', () => {
  for (const bad of [
    { birthDate: '2006-02-30' }, { examDate: '2006-02-29' }, { labNumber: 0 }, { labNumber: 100 },
    { birthDate: '2027-01-01' }, { firstName: '<script>' }, { lastName: '' }
  ]) assert.throws(() => validateInput({ ...sample, ...bad }), ValidationError);
});

test('API возвращает результат без записи данных в URL', async () => {
  const res = await api(sample);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const data = await res.json();
  assert.equal(data.labNumber, 4);
  assert.equal(data.percent, 36);
  assert.ok(data.meme.src.startsWith('/memes/'));
});

test('API защищён от неверных методов, JSON и больших запросов', async () => {
  assert.equal((await api({ ...sample, labNumber: -1 })).status, 400);
  assert.equal((await api(sample, '/api/missing')).status, 404);
  assert.equal((await worker.fetch(new Request('https://example.com/api/predict'), {})).status, 405);
  const health = await worker.fetch(new Request('https://example.com/api/health'), {});
  assert.equal((await health.json()).ok, true);
  const broken = new Request('https://example.com/api/predict', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  assert.equal((await worker.fetch(broken, {})).status, 400);
});

test('Сергей Влад с точной датой рождения получает режим бога плюсов', async () => {
  const identity = { ...sample, firstName: '  СЕРГЕЙ  ', lastName: 'ВлАд', birthDate: '2000-01-02' };
  for (const changes of [{}, { labNumber: 99 }, { examDate: '2030-01-01' }]) {
    const result = await predict({ ...identity, ...changes });
    assert.equal(result.percent, 100);
    assert.equal(result.isPlusGod, true);
    assert.equal(result.verdict, 'ТЫ ПРОСТО БОГ ПЛЮСОВ');
    assert.equal(result.code, 'GOD_OF_CPP');
    assert.equal(result.fictitiousDops, 0);
  }
  for (const change of [{ birthDate: '1998-03-07' }, { firstName: 'Влад', lastName: 'Сергей' }, { lastName: 'Владов' }]) {
    assert.equal((await predict({ ...identity, ...change })).isPlusGod, false);
  }
});

test('каждая выдача содержит повторяемую задачу с разбором, включая обе пасхалки', async () => {
  const ids = new Set();
  for (let labNumber = 1; labNumber <= 99; labNumber++) {
    const result = await predict({ ...sample, labNumber });
    const repeated = await predict({ ...sample, labNumber });
    assert.deepEqual(result.question, repeated.question);
    ids.add(result.question.id);
    assert.ok(result.question.answer.every(paragraph => paragraph.length > 40));
    assert.ok(result.question.code.length > 0);
    assert.ok(result.question.references.every(ref => ref.url.startsWith('https://timsong-cpp.github.io/cppwp/n4950/')));
  }
  assert.ok(ids.size >= 24);
  assert.ok((await predict({ ...sample, firstName: 'Матвей' })).question);
  assert.ok((await predict({ ...sample, firstName: 'Сергей', lastName: 'Влад', birthDate: '2000-01-02' })).question);
});
