import test from 'node:test';
import assert from 'node:assert/strict';
import { QUESTIONS, questionForDigest } from '../src/questions.js';

test('банк содержит ровно 500 разных задач, прежние 32 остаются в начале', () => {
  assert.equal(QUESTIONS.length, 500);
  assert.deepEqual(QUESTIONS.slice(0, 32).map(q => q.id), [
    'empty-class', 'anonymous-sizeof', 'byte-size', 'malloc-replacement', 'padding', 'sizeof-side-effect',
    'decltype-parentheses', 'named-rvalue-reference', 'move-const', 'reserve-not-resize', 'vector-old-end',
    'returned-reference', 'string-view', 'initializer-list-unique', 'copy-elision', 'deleted-move',
    'virtual-constructor', 'base-delete', 'destructor-throw', 'noexcept-call', 'strict-aliasing',
    'signed-unsigned', 'overflow', 'forwarding-reference', 'placement-lifetime', 'array-decay',
    'init-list-priority', 'moved-from', 'dependent-name', 'member-order', 'null-overload', 'shared-alias'
  ]);
  for (const field of ['id', 'title', 'code']) {
    const normalized = QUESTIONS.map(q => q[field].replace(/\s+/g, ' ').trim());
    assert.equal(new Set(normalized).size, QUESTIONS.length, `повторяется ${field}`);
  }
  const answers = QUESTIONS.map(q => q.answer.join(' ').replace(/\s+/g, ' ').trim());
  assert.equal(new Set(answers).size, QUESTIONS.length, 'повторяется разбор');
});

test('все задачи совместимы с карточкой: код, разбор и ссылки C++23', () => {
  for (const question of QUESTIONS) {
    for (const key of ['id', 'topic', 'title', 'prompt', 'code']) {
      assert.equal(typeof question[key], 'string', `${question.id}: ${key}`);
      assert.ok(question[key].trim(), `${question.id}: пустой ${key}`);
    }
    assert.match(question.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(question.answer.length > 0, question.id);
    assert.ok(question.answer.every(p => typeof p === 'string' && p.length > 40), question.id);
    assert.ok(question.references.length > 0, question.id);
    for (const ref of question.references) {
      assert.match(ref.label, /^\[[a-z0-9]+(?:[.-][a-z0-9]+)*\]$/);
      assert.equal(ref.url, `https://timsong-cpp.github.io/cppwp/n4950/${ref.label.slice(1, -1)}`);
    }
  }
});

test('каждая из 500 задач достижима по двум байтам хеша, выбор повторяется', () => {
  const digest = new Uint8Array(32);
  const counts = new Map(QUESTIONS.map(q => [q.id, 0]));
  for (let value = 0; value < 65536; value++) {
    digest[21] = value >> 8;
    digest[22] = value & 255;
    const question = questionForDigest(digest);
    assert.equal(question, QUESTIONS[value % 500]);
    assert.equal(questionForDigest(digest), question);
    counts.set(question.id, counts.get(question.id) + 1);
  }
  assert.ok([...counts.values()].every(n => n === 131 || n === 132));
  digest.fill(255);
  assert.equal(questionForDigest(digest), QUESTIONS[35]);
});
