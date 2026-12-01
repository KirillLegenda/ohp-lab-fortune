// VladDrop is a free, browser-local meme collection. Each opening is independent.
export const RARITIES = Object.freeze({
  common: Object.freeze({ label: 'Обычный', color: '#a4b1c0' }),
  rare: Object.freeze({ label: 'Редкий', color: '#6ba6ff' }),
  epic: Object.freeze({ label: 'Эпический', color: '#ba80ff' }),
  legendary: Object.freeze({ label: 'Легендарный', color: '#f6c862' })
});

export const MEMES = Object.freeze([
  { id: 'one-more-question', title: 'Ещё один вопрос', caption: 'Лаба закончилась. Вопросы Влада Сергея — нет.', image: '/memes/oracle.webp', rarity: 'common' },
  { id: 'sleep-mode', title: 'Sleep mode', caption: 'Ты спишь. Влад Сергей проверяет lifetime твоего сна.', image: '/memes/sleep.webp', rarity: 'common' },
  { id: 'stack-overflow', title: 'Переполнение стека', caption: 'Рекурсия вопросов достигла предела твоей памяти.', image: '/memes/stack.webp', rarity: 'common' },
  { id: 'compile-again', title: 'Только Матвей сдаст', caption: 'Влад Сергей приготовил дополнительный вопрос. Матвей приготовил ответ.', image: '/memes/matvey.webp', rarity: 'common' },
  { id: 'flying-pointers', title: 'Указатель в полёте', caption: 'Влад Сергей отпустил указатель. Теперь он свободен.', image: '/memes/flight.webp', rarity: 'rare' },
  { id: 'strict-aliasing', title: 'Две стороны защиты', caption: 'С одной стороны — твой код. С другой — ещё один вопрос.', image: '/memes/vladdrop-half-mask.webp', rarity: 'rare' },
  { id: 'oracle-of-cpp', title: 'Тасок много, ОП одна', caption: 'Зелёный терминал. Красные тесты. Влад Сергей уже здесь.', image: '/memes/vladdrop-green-hacker.webp', rarity: 'rare' },
  { id: 'destructor-time', title: 'Влад-демон', caption: 'Влад Сергей отправил тебя на допсу. Соболезнования.', image: '/memes/demon-error.webp', rarity: 'rare' },
  { id: 'cult-member', title: 'Посвящение в культ', caption: 'Сначала ты учишь C++. Потом C++ учит тебя.', image: '/memes/cult.webp', rarity: 'epic' },
  { id: 'undefined-sergey', title: 'Большой Влад Сергей', caption: 'Пока существует указатель, существует и дополнительный вопрос.', image: '/memes/vladdrop-big-brother.webp', rarity: 'epic' },
  { id: 'final-boss', title: 'Праймовый Джиган', caption: 'Можно без дополнительного вопроса? Нет.', image: '/memes/vladdrop-prime-djigan.webp', rarity: 'epic' },
  { id: 'perfect-balance', title: 'Баланс плюсов', caption: 'Один плюс за код. Второй — за объяснение lifetime.', image: '/memes/yinyang.webp', rarity: 'epic' },
  { id: 'saint-plusser', title: 'Святой Плюссер', caption: 'Благословение получено. Лабу всё равно защищать.', image: '/memes/saint.webp', rarity: 'legendary' },
  { id: 'god-of-cpp', title: 'Владыка C++', caption: 'Влад Сергей скомпилировал стандарт силой взгляда.', image: '/memes/vladdrop-cpp-emperor.webp', rarity: 'legendary' },
  { id: 'no-more-questions', title: 'Защитная среда', caption: 'Обычная среда. Необычное количество дополнительных вопросов.', image: '/memes/vladdrop-defense-wednesday.webp', rarity: 'legendary' },
  { id: 'lab-accepted', title: 'Суд Допсы', caption: 'ВЛАД. СЕРГЕЙ. ДОПСА. Приговор скомпилирован.', image: '/memes/vladdrop-court.webp', rarity: 'legendary' },
  { id: 'forge-of-cpp', title: 'Кузница плюсов', caption: 'Код закалён в горниле компилятора. Теперь объясни каждую строчку.', image: '/memes/vladdrop-gen-compile.webp', rarity: 'common' },
  { id: 'all-tests-green', title: 'Все тесты зелёные', caption: 'Влад Сергей нажимает красную кнопку: добавим ещё один.', image: '/memes/vladdrop-gen-green-tests.webp', rarity: 'common' },
  { id: 'bug-detective', title: 'Детектив undefined', caption: 'Баг найден. Мотив установлен. Осталось твоё объяснение.', image: '/memes/vladdrop-gen-detective.webp', rarity: 'common' },
  { id: 'null-space', title: 'Пустота по указателю', caption: 'Указатель есть. Объекта нет. В космосе никто не услышит твой segfault.', image: '/memes/vladdrop-gen-nullptr.webp', rarity: 'rare' },
  { id: 'container-captain', title: 'Капитан контейнеров', caption: 'Груз доставлен. Все итераторы остались в прошлом порту.', image: '/memes/vladdrop-gen-docker.webp', rarity: 'rare' },
  { id: 'destructor-encore', title: 'Деструктор на бис', caption: 'Последний аккорд принадлежит ~T(). Объект концерт не пережил.', image: '/memes/vladdrop-gen-destructor.webp', rarity: 'rare' },
  { id: 'const-gambit', title: 'Гамбит Святого Плюссера', caption: 'Ты просчитал все ходы. Но не вопрос про const.', image: '/memes/vladdrop-gen-chess.webp', rarity: 'epic' },
  { id: 'retake-matrix', title: 'Матрица допсы', caption: 'Красная таблетка показывает стандарт. Синяя отправляет на допсу.', image: '/memes/vladdrop-gen-matrix.webp', rarity: 'epic' },
  { id: 'keeper-of-lifetime', title: 'Хранитель lifetime', caption: 'Твой lifetime истёк. А вопросы ещё нет.', image: '/memes/vladdrop-gen-lifetime.webp', rarity: 'legendary' },
  { id: 'template-dragon', title: 'Повелитель шаблонов', caption: 'Шаблон призван. Ошибка инстанцирования заняла триста строк.', image: '/memes/vladdrop-gen-dragon.webp', rarity: 'legendary' },
  { id: 'tokens-one-retake', title: 'Токенов много, допса одна', caption: 'Контекст на миллион токенов. Вердикт Влада Сергея помещается в одно слово: допса.', image: '/memes/vladdrop-gen-tokens.webp', rarity: 'epic' },
  { id: 'semester-first-lab', title: 'Конец сема, начало первой', caption: 'Семестр заканчивается. Первая лабораторная — нет. Влад Сергей уже заварил чай.', image: '/memes/vladdrop-gen-semester-first.webp', rarity: 'common' },
  { id: 'stuck-on-lab-one', title: 'Тот самый чел с первой', caption: 'Все уже ищут маршруты для пятой. Ты всё ещё ищешь, как сдать первую.', image: '/memes/vladdrop-gen-that-guy.webp', rarity: 'rare' },
  { id: 'lab5-api-quota', title: '500 запросов на отладку', caption: '500 запросов в день. На маршруты не осталось: все ушли на отладку пятой лабы.', image: '/memes/vladdrop-gen-lab5-quota.webp', rarity: 'common' },
  { id: 'lab5-stale-cache', title: 'Кэш прошлого семестра', caption: 'Кэш найден. Поезд ушёл. TTL никто не проверил.', image: '/memes/vladdrop-gen-lab5-cache.webp', rarity: 'rare' },
  { id: 'lab5-one-transfer', title: 'Одна пересадка до допсы', caption: 'Не больше одной пересадки. Влад Сергей построил маршрут с лабы прямо на допсу.', image: '/memes/vladdrop-gen-lab5-transfer.webp', rarity: 'epic' },
  { id: 'lab5-mock-reality', title: 'Зелёный gmock, красный API', caption: 'С gmock все тесты прошли. Настоящий HTTP принёс таймаут, битый JSON и ещё один вопрос.', image: '/memes/vladdrop-gen-lab5-mock.webp', rarity: 'legendary' },
  { id: 'five-thousand-lines', title: '5000 строк, ноль результата', caption: 'Написал пять тысяч строк. Влад Сергей запустил программу. Не заработало вообще ничего.', image: '/memes/vladdrop-gen-five-thousand.webp', rarity: 'common' },
  { id: 'define-hostage', title: 'Те самые #define', caption: 'Макросы переопределили const, private и calloc. Теперь не только компилятор, но и Влад Сергей в заложниках у препроцессора.', image: '/memes/vladdrop-gen-define-hostage.webp', rarity: 'epic' },
  { id: 'time-perception', title: 'Один вопрос — вечность', caption: 'Часы в аудитории идут. Дополнительный вопрос Влада Сергея живёт в собственной системе отсчёта.', image: '/memes/vladdrop-gen-time-perception.webp', rarity: 'epic' },
  { id: 'network-throughput', title: 'Пакеты быстрее лабы', caption: 'Пакеты летят через виртуальную сеть. Твоя лаба всё ещё ждёт разрешения на вход.', image: '/memes/vladdrop-gen-network-throughput.webp', rarity: 'rare' },
  { id: 'cpp-pszh', title: 'ПСЖ по C++', caption: 'Влад. Сергей. На защите останется только один.', image: '/memes/vladdrop-pszh-cpp.jpg', rarity: 'epic' }
].map(Object.freeze));

export const CASES = Object.freeze([
  { id: 'first-lab', name: 'Первая лаба', subtitle: 'Сначала всё казалось простым.', tag: 'ДЛЯ РАЗОГРЕВА', accent: '#a9d976', image: '/memes/sleep.webp', weights: { common: 66.5, rare: 25, epic: 8, legendary: 0.5 } },
  { id: 'undefined-behavior', name: 'Undefined Behavior', subtitle: 'Стандарт такого не обещал.', tag: 'ОПАСНО ДЛЯ СТЕКА', accent: '#6ba6ff', image: '/memes/demon-error.webp', weights: { common: 49, rare: 35, epic: 15, legendary: 1 } },
  { id: 'plusser-cult', name: 'Культ Плюссера', subtitle: 'Прими благословение плюсов.', tag: 'КУЛЬТОВЫЙ ДРОП', accent: '#ba80ff', image: '/memes/cult.webp', weights: { common: 38, rare: 35, epic: 25, legendary: 2 } },
  { id: 'last-retake', name: 'Последняя допса', subtitle: 'За гранью обычной компиляции.', tag: '3% ЛЕГЕНДАРНЫХ', accent: '#f6c862', image: '/memes/saint.webp', weights: { common: 32, rare: 30, epic: 35, legendary: 3 } }
].map(item => Object.freeze({ ...item, weights: Object.freeze(item.weights) })));

const rarityOrder = Object.keys(RARITIES);
const memeById = new Map(MEMES.map(meme => [meme.id, meme]));
const caseById = new Map(CASES.map(item => [item.id, item]));
const rarityPools = Object.fromEntries(rarityOrder.map(rarity => [rarity, MEMES.filter(meme => meme.rarity === rarity)]));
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
  if (typeof random !== 'function') throw new TypeError('Ожидается функция случайного выбора.');
  const value = random();
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value >= 1) {
    throw new RangeError('Случайное значение должно быть от 0 включительно до 1 исключительно.');
  }
  // Compare normalized cumulative intervals directly. This also preserves the
  // final interval when a value immediately below 1 would round to 100 * value.
  let precedingWeight = 0;
  for (const rarity of rarityOrder) {
    const weight = selectedCase.weights[rarity];
    const pool = rarityPools[rarity];
    for (let index = 0; index < pool.length; index++) {
      const end = (precedingWeight + (index + 1) * weight / pool.length) / 100;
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
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1 ||
      !value.counts || typeof value.counts !== 'object' || Array.isArray(value.counts)) return result;
  for (const meme of MEMES) {
    if (!Object.hasOwn(value.counts, meme.id)) continue;
    const count = value.counts[meme.id];
    if (Number.isSafeInteger(count) && count > 0) result.counts[meme.id] = Math.min(count, MAX_COUNT);
  }
  return result;
}

export function addDrop(inventory, memeId) {
  getMeme(memeId);
  const result = sanitizeInventory(inventory);
  result.counts[memeId] = Math.min((result.counts[memeId] || 0) + 1, MAX_COUNT);
  return result;
}
