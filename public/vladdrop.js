import {
  RARITIES,
  MEMES,
  CASES,
  getMeme,
  chooseDrop,
  getMemeChance,
  createInventory,
  sanitizeInventory,
  addDrop,
} from './vladdrop-core.js';
import { recordSpin } from './vladdrop-stats.js';
import { currentUser, authReady } from './auth.js';
import {
  accountDraw,
  refreshCommunity,
  hasPendingAccountDraw,
} from './vladdrop-community.js';

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'ohp.vladdrop.inventory.v1';
const number = new Intl.NumberFormat('ru-RU');
const percent = (value) =>
  `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value)}%`;
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
let inventory = createInventory();
let storageAvailable = true;
let selectedCase = CASES[0];
let rarityFilter = 'all';
let spinning = false;
let lastDrop = null;
let reelAnimation = null;
let winnerIndex = null;
let inspectingId = null;
let pendingDrop = null;
let shownDrop = null;
let lockedPage = null;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function image(src, alt, lazy = true) {
  const node = element('img');
  node.src = src;
  node.alt = alt;
  node.draggable = false;
  if (lazy) node.loading = 'lazy';
  return node;
}
function setRarity(node, rarity) {
  node.style.setProperty('--rarity', RARITIES[rarity].color);
}
function random() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 0x100000000;
}
function storageNotice() {
  $('drop-storage-note').textContent = storageAvailable
    ? 'Сохраняется в этом браузере'
    : 'Хранилище недоступно · коллекция до закрытия страницы';
}
function readInventory() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value ? sanitizeInventory(JSON.parse(value)) : createInventory();
  } catch {
    // Invalid JSON can be replaced on the next opening; blocked storage stays usable in memory.
    try {
      localStorage.getItem(STORAGE_KEY);
    } catch {
      storageAvailable = false;
    }
    return inventory;
  }
}
function saveInventory() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(inventory));
  } catch {
    storageAvailable = false;
  }
  storageNotice();
}
async function commitDrop() {
  const commit = async () => {
    await authReady;
    if (storageAvailable) inventory = readInventory();
    const recorded = currentUser() ? await accountDraw(selectedCase.id) : null;
    const meme = recorded
      ? getMeme(recorded.meme.id)
      : chooseDrop(selectedCase.id, random);
    const isNew = !inventory.counts[meme.id];
    inventory = addDrop(inventory, meme.id);
    saveInventory();
    return { meme, isNew, serverRecorded: Boolean(recorded) };
  };
  // Coordinate openings in different tabs of the same browser.
  return navigator.locks?.request
    ? navigator.locks.request(STORAGE_KEY, commit)
    : commit();
}
function updateStats() {
  const unique = Object.keys(inventory.counts).length;
  const total = Object.values(inventory.counts).reduce(
    (sum, count) => sum + count,
    0,
  );
  $('drop-total').textContent = number.format(total);
  $('drop-unique').textContent = unique;
  $('drop-catalog-size').textContent = `/ ${MEMES.length}`;
  $('drop-owned-count').textContent = unique;
  $('drop-collection-progress').textContent =
    unique === MEMES.length
      ? 'Полный культ собран. Святой Плюссер одобряет.'
      : `Собрано ${unique} из ${MEMES.length} · осталось открыть ${MEMES.length - unique}`;
}
function renderCases() {
  $('drop-cases').replaceChildren(
    ...CASES.map((item) => {
      const button = element('button', 'drop-case');
      button.type = 'button';
      button.dataset.caseId = item.id;
      button.style.setProperty('--case-accent', item.accent);
      button.setAttribute('aria-pressed', String(item === selectedCase));
      button.setAttribute(
        'aria-label',
        `${item.name}. Бесплатно. Легендарный дроп: ${percent(item.weights.legendary)}.`,
      );
      const top = element('span', 'drop-case-top');
      top.append(
        element('span', '', item.tag),
        element('span', 'drop-case-selected', '✓'),
      );
      const art = element('span', 'drop-case-art');
      art.setAttribute('aria-hidden', 'true');
      const crate = element('span', 'drop-crate');
      const face = element('span', 'drop-crate-face');
      face.append(image(item.image, ''));
      crate.append(face, element('span', 'drop-crate-lock', '◆'));
      art.append(crate);
      const copy = element('span', 'drop-case-copy');
      const bottom = element('span', 'drop-case-bottom');
      bottom.append(
        element('b', '', 'БЕСПЛАТНО'),
        element('span', '', `${percent(item.weights.legendary)} LEGENDARY`),
      );
      copy.append(
        element('strong', '', item.name),
        element('small', '', item.subtitle),
        bottom,
      );
      button.append(top, art, copy);
      button.addEventListener('click', () => selectCase(item));
      return button;
    }),
  );
}
function renderOdds() {
  $('drop-odds-list').replaceChildren(
    ...Object.entries(RARITIES).map(([key, rarity]) => {
      const item = element(
        'span',
        'drop-odds-item',
        `◆ ${rarity.label} — ${percent(selectedCase.weights[key])}`,
      );
      setRarity(item, key);
      return item;
    }),
  );
}
function reelCard(meme) {
  const card = element('div', 'drop-reel-card');
  card.dataset.memeId = meme.id;
  setRarity(card, meme.rarity);
  card.append(image(meme.image, '', false), element('strong', '', meme.title));
  return card;
}
function resetReel() {
  winnerIndex = null;
  const preview = Array.from(
    { length: 11 },
    (_, index) =>
      MEMES[(index * 5 + CASES.indexOf(selectedCase) * 3) % MEMES.length],
  );
  $('drop-reel-track').replaceChildren(...preview.map(reelCard));
  $('drop-reel-track').style.transform =
    `translateX(${$('drop-reel').clientWidth / 2 - 4 * 140 - 65}px)`;
}
function selectCase(item) {
  if (spinning) return;
  selectedCase = item;
  $('drop-case-title').textContent = item.name;
  for (const button of $('drop-cases').children)
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.caseId === item.id),
    );
  renderOdds();
  renderCollection();
  resetReel();
}
function renderFilters() {
  const options = [
    ['all', 'Все мемы'],
    ...Object.entries(RARITIES).map(([key, rarity]) => [key, rarity.label]),
  ];
  $('drop-filters').replaceChildren(
    ...options.map(([key, label]) => {
      const button = element('button', 'drop-filter', label);
      button.type = 'button';
      button.dataset.rarity = key;
      button.setAttribute('aria-pressed', String(key === rarityFilter));
      button.addEventListener('click', () => {
        rarityFilter = key;
        for (const other of $('drop-filters').children)
          other.setAttribute('aria-pressed', String(other === button));
        renderCollection();
      });
      return button;
    }),
  );
}
function renderCollection() {
  const ownedOnly = $('drop-owned-only').checked;
  const visible = MEMES.filter(
    (meme) =>
      (rarityFilter === 'all' || rarityFilter === meme.rarity) &&
      (!ownedOnly || inventory.counts[meme.id]),
  );
  $('drop-collection-empty').hidden = visible.length > 0;
  $('drop-meme-grid').replaceChildren(
    ...visible.map((meme) => {
      const count = inventory.counts[meme.id] || 0;
      const card = element(
        'button',
        `drop-meme-card${count ? '' : ' is-locked'}`,
      );
      card.type = 'button';
      card.dataset.memeId = meme.id;
      setRarity(card, meme.rarity);
      card.setAttribute(
        'aria-label',
        `${meme.title}. ${RARITIES[meme.rarity].label}. ${count ? `В коллекции: ${count}.` : 'Ещё не выпал.'} Шанс в выбранном кейсе: ${percent(getMemeChance(selectedCase.id, meme.id))}. Открыть мем.`,
      );
      const art = element('span', 'drop-meme-art');
      art.append(
        image(meme.image, ''),
        element(
          'span',
          'drop-meme-count',
          count ? `×${number.format(count)}` : '◇',
        ),
      );
      const copy = element('span', 'drop-meme-copy');
      const meta = element('span', 'drop-meme-meta');
      meta.append(
        element('span', '', count ? 'В КОЛЛЕКЦИИ' : 'ЕЩЁ НЕ ВЫПАЛ'),
        element('span', '', percent(getMemeChance(selectedCase.id, meme.id))),
      );
      copy.append(
        element('span', 'drop-rarity', RARITIES[meme.rarity].label),
        element('strong', '', meme.title),
        meta,
      );
      card.append(art, copy);
      card.addEventListener('click', () => inspectMeme(meme));
      return card;
    }),
  );
}
function inspectMeme(meme) {
  inspectingId = meme.id;
  const dialog = $('drop-meme-dialog');
  setRarity(dialog, meme.rarity);
  $('drop-meme-image').src = meme.image;
  $('drop-meme-image').alt = meme.title;
  $('drop-meme-title').textContent = meme.title;
  $('drop-meme-rarity').textContent = RARITIES[meme.rarity].label;
  $('drop-meme-caption').textContent = meme.caption;
  $('drop-meme-owned').textContent =
    `В коллекции: ${number.format(inventory.counts[meme.id] || 0)} · шанс в «${selectedCase.name}»: ${percent(getMemeChance(selectedCase.id, meme.id))}`;
  if (!dialog.open) dialog.showModal();
}
function lockDropBackground() {
  if (lockedPage) return;
  const body = document.body;
  lockedPage = {
    x: window.scrollX,
    y: window.scrollY,
    overflow: body.style.overflow,
    position: body.style.position,
    top: body.style.top,
    left: body.style.left,
    width: body.style.width,
    htmlOverflow: document.documentElement.style.overflow,
  };
  body.style.overflow = 'hidden';
  body.style.position = 'fixed';
  body.style.top = `${-lockedPage.y}px`;
  body.style.left = `${-lockedPage.x}px`;
  body.style.width = '100%';
  document.documentElement.style.overflow = 'hidden';
}
function unlockDropBackground() {
  if (!lockedPage) return;
  const state = lockedPage;
  lockedPage = null;
  const body = document.body;
  for (const key of ['overflow', 'position', 'top', 'left', 'width'])
    body.style[key] = state[key];
  document.documentElement.style.overflow = state.htmlOverflow;
  window.scrollTo({ left: state.x, top: state.y, behavior: 'instant' });
}
function showPendingDrop() {
  if (
    !pendingDrop ||
    $('vladdrop-view').hidden ||
    document.hidden ||
    document.querySelector('dialog[open]')
  )
    return;
  const drop = pendingDrop;
  const { meme, isNew, case: sourceCase } = drop;
  const dialog = $('drop-win-dialog');
  setRarity(dialog, meme.rarity);
  dialog.dataset.rarity = meme.rarity;
  dialog.returnValue = 'dismiss';
  $('drop-win-image').src = meme.image;
  $('drop-win-image').alt = meme.title;
  $('drop-win-title').textContent = meme.title;
  $('drop-win-rarity').textContent = RARITIES[meme.rarity].label;
  $('drop-win-new').textContent = isNew
    ? 'НОВЫЙ МЕМ'
    : `×${number.format(inventory.counts[meme.id] || 1)} В КОЛЛЕКЦИИ`;
  $('drop-win-caption').textContent = meme.caption;
  $('drop-win-source').textContent =
    `Кейс «${sourceCase.name}» · шанс ${percent(getMemeChance(sourceCase.id, meme.id))}`;
  try {
    dialog.showModal();
  } catch {
    return;
  }
  pendingDrop = null;
  shownDrop = drop;
  lockDropBackground();
  $('drop-win-close').focus({ preventScroll: true });
}
function goToCollection() {
  rarityFilter = 'all';
  $('drop-owned-only').checked = true;
  renderFilters();
  renderCollection();
  const title = $('drop-collection-title');
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
  title.scrollIntoView({
    behavior: motion.matches ? 'instant' : 'smooth',
    block: 'start',
  });
}
function revealDrop(meme, isNew) {
  lastDrop = meme;
  $('drop-result-empty').hidden = true;
  $('drop-result-content').hidden = false;
  setRarity($('drop-result'), meme.rarity);
  $('drop-result-image').src = meme.image;
  $('drop-result-image').alt = meme.title;
  $('drop-result-rarity').textContent = RARITIES[meme.rarity].label;
  $('drop-result-title').textContent = meme.title;
  $('drop-result-caption').textContent = meme.caption;
  $('drop-result-new').textContent = isNew
    ? 'NEW'
    : `×${number.format(inventory.counts[meme.id])}`;
  $('drop-announcement').textContent =
    `${isNew ? 'Новый мем! ' : 'Ещё один в коллекцию! '}${meme.title} · ${RARITIES[meme.rarity].label} · шанс ${percent(getMemeChance(selectedCase.id, meme.id))}.`;
  $('drop-machine-status').textContent = 'DROP RECEIVED';
  updateStats();
  renderCollection();
  pendingDrop = { meme, isNew, case: selectedCase };
  showPendingDrop();
}
async function openCase() {
  if (spinning) return;
  spinning = true;
  $('drop-open').disabled = true;
  $('drop-fast').disabled = true;
  for (const button of $('drop-cases').children) button.disabled = true;
  $('drop-opening')?.setAttribute('aria-busy', 'true');
  $('drop-machine-status').textContent = 'COMPILING LUCK…';
  $('drop-open-label').textContent = 'Ищем твоего Серёгу…';
  $('drop-announcement').textContent =
    'Кейс открывается. Святой Плюссер решает твою судьбу…';
  try {
    // Persist the actual drop before the animation, so a reload cannot lose it.
    const { meme, isNew, serverRecorded } = await commitDrop();
    if (!serverRecorded) recordSpin(selectedCase.id);
    const track = $('drop-reel-track');
    winnerIndex = 32;
    const cards = Array.from({ length: 39 }, (_, index) =>
      reelCard(
        index === winnerIndex ? meme : chooseDrop(selectedCase.id, random),
      ),
    );
    track.replaceChildren(...cards);
    const target = $('drop-reel').clientWidth / 2 - winnerIndex * 140 - 65;
    track.style.transform = `translateX(${target}px)`;
    const duration = motion.matches ? 0 : $('drop-fast').checked ? 650 : 4200;
    if (duration) {
      reelAnimation = track.animate(
        [
          { transform: 'translateX(0px)' },
          { transform: `translateX(${target}px)` },
        ],
        { duration, easing: 'cubic-bezier(.12,.69,.12,1)' },
      );
      await reelAnimation.finished;
    }
    cards[winnerIndex].classList.add('is-winner');
    revealDrop(meme, isNew);
  } catch {
    $('drop-machine-status').textContent = 'TRY AGAIN';
    $('drop-announcement').textContent =
      'Не удалось показать рулетку. Сохранённые мемы остаются в коллекции. Попробуй ещё раз.';
    updateStats();
    renderCollection();
  } finally {
    reelAnimation = null;
    spinning = false;
    $('drop-open').disabled = false;
    $('drop-fast').disabled = false;
    for (const button of $('drop-cases').children) button.disabled = false;
    $('drop-open-label').textContent = 'Открыть ещё раз';
    $('drop-opening')?.setAttribute('aria-busy', 'false');
    if (currentUser()) void refreshCommunity();
  }
}
function alignReel() {
  if ($('vladdrop-view').hidden) return;
  if (reelAnimation) reelAnimation.finish();
  if (winnerIndex !== null)
    $('drop-reel-track').style.transform =
      `translateX(${$('drop-reel').clientWidth / 2 - winnerIndex * 140 - 65}px)`;
  else resetReel();
}

inventory = readInventory();
renderCases();
renderFilters();
renderOdds();
renderCollection();
updateStats();
storageNotice();
resetReel();
$('drop-open').addEventListener('click', openCase);
$('drop-owned-only').addEventListener('change', renderCollection);
$('drop-result-inspect').addEventListener('click', () => {
  if (lastDrop) inspectMeme(lastDrop);
});
$('drop-to-collection').addEventListener('click', goToCollection);
$('drop-win-close').addEventListener('click', () =>
  $('drop-win-dialog').close('dismiss'),
);
$('drop-win-again').addEventListener('click', () =>
  $('drop-win-dialog').close('again'),
);
$('drop-win-collection').addEventListener('click', () =>
  $('drop-win-dialog').close('collection'),
);
$('drop-win-dialog').addEventListener('close', (event) => {
  unlockDropBackground();
  const drop = shownDrop;
  shownDrop = null;
  if ($('vladdrop-view').hidden) return;
  if (event.target.returnValue === 'collection') {
    goToCollection();
    return;
  }
  $('drop-open').focus({ preventScroll: true });
  if (event.target.returnValue === 'again' && drop) {
    selectCase(drop.case);
    openCase();
  }
});
$('drop-meme-close').addEventListener('click', () =>
  $('drop-meme-dialog').close(),
);
$('drop-meme-dialog').addEventListener('click', (event) => {
  if (event.target === $('drop-meme-dialog')) {
    const rect = event.target.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      event.target.close();
  }
});
document.addEventListener('ohp:tabchange', (event) => {
  if (event.detail.tab === 'vladdrop-tab')
    requestAnimationFrame(() => {
      alignReel();
      showPendingDrop();
    });
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) showPendingDrop();
});
document.addEventListener(
  'close',
  () => requestAnimationFrame(showPendingDrop),
  true,
);
window.addEventListener('resize', alignReel);
document.addEventListener('ohp:accountcards', (event) => {
  if (spinning || hasPendingAccountDraw()) return;
  if (storageAvailable) inventory = readInventory();
  for (const [id, count] of Object.entries(event.detail)) {
    try {
      getMeme(id);
    } catch {
      continue;
    }
    if (Number.isSafeInteger(count) && count > (inventory.counts[id] || 0))
      inventory.counts[id] = count;
  }
  saveInventory();
  updateStats();
  renderCollection();
});
window.addEventListener('storage', (event) => {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  inventory = readInventory();
  updateStats();
  renderCollection();
  if ($('drop-meme-dialog').open && inspectingId)
    inspectMeme(getMeme(inspectingId));
});
