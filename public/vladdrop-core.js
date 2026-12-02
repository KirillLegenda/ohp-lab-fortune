import catalog from './catalog.json' with { type: 'json' };
// VladDrop is a free, browser-local meme collection. Each opening is independent.
export const RARITIES = Object.freeze({
  common: Object.freeze({ label: 'Обычный', color: '#a4b1c0' }),
  rare: Object.freeze({ label: 'Редкий', color: '#6ba6ff' }),
  epic: Object.freeze({ label: 'Эпический', color: '#ba80ff' }),
  legendary: Object.freeze({ label: 'Легендарный', color: '#f6c862' }),
});

export const MEMES = Object.freeze(catalog.memes.map(Object.freeze));
export const CASES = Object.freeze(
  catalog.cases.map((item) =>
    Object.freeze({ ...item, weights: Object.freeze(item.weights) }),
  ),
);

const rarityOrder = Object.keys(RARITIES);
const memeById = new Map(MEMES.map((meme) => [meme.id, meme]));
const caseById = new Map(CASES.map((item) => [item.id, item]));
const rarityPools = Object.fromEntries(
  rarityOrder.map((rarity) => [
    rarity,
    MEMES.filter((meme) => meme.rarity === rarity),
  ]),
);
const MAX_COUNT = 1_000_000;

export function getCase(id) {
  const result = caseById.get(id);
  if (!result) throw new RangeError('Неизвестный кейс VladDrop.');
  return result;
}

export function getMeme(id) {
  const result = memeById.get(id);
  if (!result) throw new RangeError('Неизвестный мем VladDrop.');
  return result;
}

export function chooseDrop(caseId, random = Math.random) {
  const selectedCase = getCase(caseId);
  if (typeof random !== 'function')
    throw new TypeError('Ожидается функция случайного выбора.');
  const value = random();
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value >= 1
  ) {
    throw new RangeError(
      'Случайное значение должно быть от 0 включительно до 1 исключительно.',
    );
  }
  // Compare normalized cumulative intervals directly. This also preserves the
  // final interval when a value immediately below 1 would round to 100 * value.
  let precedingWeight = 0;
  for (const rarity of rarityOrder) {
    const weight = selectedCase.weights[rarity];
    const pool = rarityPools[rarity];
    for (let index = 0; index < pool.length; index++) {
      const end =
        (precedingWeight + ((index + 1) * weight) / pool.length) / 100;
      if (value < end) return pool[index];
    }
    precedingWeight += weight;
  }
}

export function getMemeChance(caseId, memeId) {
  const selectedCase = getCase(caseId);
  const meme = getMeme(memeId);
  return selectedCase.weights[meme.rarity] / rarityPools[meme.rarity].length;
}

export function createInventory() {
  return { version: 1, counts: {} };
}

export function sanitizeInventory(value) {
  const result = createInventory();
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    value.version !== 1 ||
    !value.counts ||
    typeof value.counts !== 'object' ||
    Array.isArray(value.counts)
  )
    return result;
  for (const meme of MEMES) {
    if (!Object.hasOwn(value.counts, meme.id)) continue;
    const count = value.counts[meme.id];
    if (Number.isSafeInteger(count) && count > 0)
      result.counts[meme.id] = Math.min(count, MAX_COUNT);
  }
  return result;
}

export function addDrop(inventory, memeId) {
  getMeme(memeId);
  const result = sanitizeInventory(inventory);
  result.counts[memeId] = Math.min((result.counts[memeId] || 0) + 1, MAX_COUNT);
  return result;
}
