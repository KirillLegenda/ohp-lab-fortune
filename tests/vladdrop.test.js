import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RARITIES, MEMES, CASES, getCase, getMeme, chooseDrop, getMemeChance, createInventory, sanitizeInventory, addDrop } from '../public/vladdrop-core.js';

test('VladDrop: каталог полон, ID уникальны, картинки существуют, шансы дают 100%', () => {
  assert.equal(CASES.length, 4);
  assert.equal(MEMES.length, 38);
  assert.equal(new Set(MEMES.map(meme => meme.image)).size, MEMES.length);
  assert.equal(MEMES.filter(meme => meme.image.startsWith('/memes/vladdrop-gen-')).length, 21);
  assert.equal(new Set(CASES.map(item => item.id)).size, CASES.length);
  assert.equal(new Set(MEMES.map(item => item.id)).size, MEMES.length);
  for (const meme of MEMES) {
    assert.ok(Object.hasOwn(RARITIES, meme.rarity));
    assert.ok(meme.title && meme.caption);
    assert.ok(existsSync(fileURLToPath(new URL(`../public${meme.image}`, import.meta.url))), meme.image);
    assert.equal(getMeme(meme.id), meme);
  }
  for (const rarity of Object.keys(RARITIES)) assert.ok(MEMES.some(meme => meme.rarity === rarity));
  for (const item of CASES) {
    assert.equal(getCase(item.id), item);
    assert.deepEqual(Object.keys(item.weights), Object.keys(RARITIES));
    assert.equal(Object.values(item.weights).reduce((sum, weight) => sum + weight, 0), 100);
    const total = MEMES.reduce((sum, meme) => sum + getMemeChance(item.id, meme.id), 0);
    assert.ok(Math.abs(total - 100) < 1e-10);
  }
  assert.deepEqual(CASES.map(item => item.weights.legendary), [0.5, 1, 2, 3]);
});

test('VladDrop: выбор на всех границах карточек совпадает с опубликованными шансами', () => {
  for (const item of CASES) {
    let precedingWeight = 0;
    for (const rarity of Object.keys(RARITIES)) {
      const pool = MEMES.filter(meme => meme.rarity === rarity);
      for (let index = 0; index < pool.length; index++) {
        const start = (precedingWeight + index * item.weights[rarity] / pool.length) / 100;
        const end = (precedingWeight + (index + 1) * item.weights[rarity] / pool.length) / 100;
        const chance = getMemeChance(item.id, pool[index].id);
        assert.ok(Math.abs((end - start) * 100 - chance) < 1e-10);
        assert.equal(chooseDrop(item.id, () => start), pool[index], `${item.id}: ${start}`);
        assert.equal(chooseDrop(item.id, () => (start + end) / 2), pool[index]);
        assert.equal(chooseDrop(item.id, () => end - Number.EPSILON), pool[index], `${item.id}: before ${end}`);
      }
      precedingWeight += item.weights[rarity];
    }
    assert.equal(chooseDrop(item.id, () => 0), MEMES[0]);
    assert.equal(chooseDrop(item.id, () => 1 - Number.EPSILON), MEMES.filter(meme => meme.rarity === 'legendary').at(-1));
  }
});

test('VladDrop: выбор вызывает RNG один раз и отклоняет неверные входные данные', () => {
  let calls = 0;
  chooseDrop(CASES[0].id, () => { calls++; return 0.5; });
  assert.equal(calls, 1);
  for (const value of [-1, -Number.EPSILON, 1, 2, NaN, Infinity, -Infinity, '0.5', null, undefined]) {
    assert.throws(() => chooseDrop(CASES[0].id, () => value), RangeError);
  }
  assert.throws(() => chooseDrop(CASES[0].id, 0.5), TypeError);
  for (const id of ['missing', '__proto__', 'constructor', '', null, undefined]) {
    assert.throws(() => getCase(id), RangeError);
    assert.throws(() => getMeme(id), RangeError);
    assert.throws(() => chooseDrop(id, () => 0), RangeError);
    assert.throws(() => getMemeChance(id, MEMES[0].id), RangeError);
    assert.throws(() => getMemeChance(CASES[0].id, id), RangeError);
    assert.throws(() => addDrop(createInventory(), id), RangeError);
  }
});

test('VladDrop: последовательность 126000 равномерных значений воспроизводит шансы неодинаковых пулов', () => {
  const sampleCount = 126_000;
  for (const item of CASES) {
    const counts = new Map(MEMES.map(meme => [meme.id, 0]));
    for (let index = 0; index < sampleCount; index++) {
      const meme = chooseDrop(item.id, () => (index + 0.5) / sampleCount);
      counts.set(meme.id, counts.get(meme.id) + 1);
    }
    for (const meme of MEMES) {
      const expected = getMemeChance(item.id, meme.id) * sampleCount / 100;
      assert.ok(Math.abs(counts.get(meme.id) - expected) <= 1);
    }
  }
});

test('VladDrop: инвентарь хранит дубликаты без изменения предыдущего состояния', () => {
  const initial = createInventory();
  const first = addDrop(initial, MEMES[0].id);
  const second = addDrop(first, MEMES[0].id);
  const third = addDrop(second, MEMES.at(-1).id);
  assert.deepEqual(initial, { version: 1, counts: {} });
  assert.deepEqual(first.counts, { [MEMES[0].id]: 1 });
  assert.equal(second.counts[MEMES[0].id], 2);
  assert.deepEqual(third.counts, { [MEMES[0].id]: 2, [MEMES.at(-1).id]: 1 });
  assert.notEqual(third.counts, second.counts);
  assert.deepEqual(sanitizeInventory(JSON.parse(JSON.stringify(third))), third);
});

test('VladDrop: расширение до 37 мемов сохраняет все 16 прежних карточек в коллекции', () => {
  const legacyIds = ['one-more-question', 'sleep-mode', 'stack-overflow', 'compile-again', 'flying-pointers', 'strict-aliasing', 'oracle-of-cpp', 'destructor-time', 'cult-member', 'undefined-sergey', 'final-boss', 'perfect-balance', 'saint-plusser', 'god-of-cpp', 'no-more-questions', 'lab-accepted'];
  const legacy = { version: 1, counts: Object.fromEntries(legacyIds.map((id, index) => [id, index + 1])) };
  assert.deepEqual(sanitizeInventory(legacy), legacy);
  const extended = addDrop(legacy, 'template-dragon');
  assert.equal(extended.counts['template-dragon'], 1);
  for (const id of legacyIds) assert.equal(extended.counts[id], legacy.counts[id]);
});

test('VladDrop: повреждённое и устаревшее хранилище восстанавливается безопасно', () => {
  for (const value of [null, undefined, 'not json', [], 1, {}, { version: 2, counts: {} }, { version: 1, counts: [] }, { version: 1, counts: null }]) {
    assert.deepEqual(sanitizeInventory(value), createInventory());
  }
  for (const count of [0, -1, 0.5, NaN, Infinity, '2', true, null, {}, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(sanitizeInventory({ version: 1, counts: { [MEMES[0].id]: count } }), createInventory());
  }
  const dirty = { version: 1, counts: { [MEMES[0].id]: 4, [MEMES[1].id]: 1_000_001, missing: 9 }, extra: 'discard' };
  assert.deepEqual(sanitizeInventory(dirty), { version: 1, counts: { [MEMES[0].id]: 4, [MEMES[1].id]: 1_000_000 } });
  assert.equal(addDrop(dirty, MEMES[1].id).counts[MEMES[1].id], 1_000_000);
  assert.equal(dirty.counts[MEMES[1].id], 1_000_001);
});

test('VladDrop: неизвестные и унаследованные свойства не попадают в инвентарь', () => {
  const inherited = Object.create({ [MEMES[0].id]: 50 });
  inherited[MEMES[1].id] = 3;
  assert.deepEqual(sanitizeInventory({ version: 1, counts: inherited }), { version: 1, counts: { [MEMES[1].id]: 3 } });
  const hostile = JSON.parse('{"version":1,"counts":{"__proto__":{"polluted":true},"constructor":5,"one-more-question":2}}');
  const clean = sanitizeInventory(hostile);
  assert.deepEqual(clean, { version: 1, counts: { 'one-more-question': 2 } });
  assert.equal({}.polluted, undefined);
  assert.equal(Object.hasOwn(clean.counts, '__proto__'), false);
  assert.equal(Object.hasOwn(clean.counts, 'constructor'), false);
});
