import { currentUser } from './auth.js';
const $ = (id) => document.getElementById(id);
const format = new Intl.NumberFormat('ru-RU');
let mode = 'spins',
  boards = { spins: [], cards: [] },
  refreshing = false;
const pendingKey = 'ohp.vladdrop.account-spin.v1';
let pendingMemory = null;
export function hasPendingAccountDraw() {
  if (pendingMemory) return true;
  try {
    return Boolean(localStorage.getItem(pendingKey));
  } catch {
    return false;
  }
}
async function api(path, body) {
  const r = await fetch('/api/vladdrop/' + path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Не удалось обновить VladDrop.');
  return data;
}
function showMe(me) {
  const logged = Boolean(currentUser() && me);
  $('drop-social-login').hidden = logged;
  $('drop-reminders-control').hidden = !logged;
  $('drop-streak-count').textContent = logged ? format.format(me.streak) : '—';
  $('drop-streak-status').textContent = logged
    ? me.spunToday
      ? 'Сегодня кейс уже открыт. Огонёк сохранён!'
      : 'Открой кейс сегодня, чтобы продолжить серию.'
    : 'Войди через Telegram, чтобы начать серию и попасть в рейтинг.';
  $('drop-account-stats').textContent = logged
    ? `${format.format(me.spins)} круток · ${me.uniqueCards} уникальных карт`
    : '';
  if (logged) $('drop-reminders-enabled').checked = me.remindersEnabled;
}
function renderBoards() {
  const list = $('drop-leaderboard');
  list.replaceChildren();
  for (const [i, row] of (boards[mode] || []).entries()) {
    const li = document.createElement('li'),
      place = document.createElement('span'),
      name = document.createElement('strong'),
      score = document.createElement('span');
    place.textContent = String(i + 1).padStart(2, '0');
    name.textContent = '@' + row.username;
    score.textContent =
      mode === 'spins'
        ? `${format.format(row.spins)} круток`
        : `${row.cards} уник. · ${format.format(row.spins)} круток`;
    li.append(place, name, score);
    list.append(li);
  }
  $('drop-leaderboard-status').textContent = list.children.length
    ? 'Топ 20 · обновляется после крутки'
    : 'Здесь пока пусто. Первая крутка после входа откроет рейтинг.';
}
export async function refreshCommunity() {
  if (refreshing) return;
  refreshing = true;
  try {
    const data = await api('community');
    boards = data.leaderboards;
    showMe(data.me);
    renderBoards();
    document.dispatchEvent(
      new CustomEvent('ohp:accountcards', { detail: data.me?.cards || {} }),
    );
  } catch {
    $('drop-leaderboard-status').textContent =
      'Рейтинг временно недоступен. Попробуем обновить позже.';
  } finally {
    refreshing = false;
  }
}
export async function accountDraw(caseId) {
  let item = pendingMemory;
  try {
    item = JSON.parse(localStorage.getItem(pendingKey)) || item;
  } catch {}
  if (
    !item ||
    item.caseId !== caseId ||
    item.owner !== currentUser()?.telegramUsername
  ) {
    item = {
      id: crypto.randomUUID(),
      caseId,
      owner: currentUser()?.telegramUsername,
    };
    pendingMemory = item;
    try {
      localStorage.setItem(pendingKey, JSON.stringify(item));
    } catch {}
  }
  // Retry the same request ID after a lost response; server returns the same card.
  const data = await api('open', item);
  pendingMemory = null;
  try {
    localStorage.removeItem(pendingKey);
  } catch {}
  showMe(data.me);
  document.dispatchEvent(new CustomEvent('ohp:spinrecorded', { detail: data }));
  void refreshCommunity();
  return data;
}
$('drop-social-login').addEventListener('click', () =>
  $('account-button').click(),
);
$('drop-reminders-enabled').addEventListener('change', async (event) => {
  const input = event.target;
  input.disabled = true;
  try {
    const data = await api('reminders', { enabled: input.checked });
    showMe(data.me);
  } catch (error) {
    input.checked = !input.checked;
    $('drop-streak-status').textContent = error.message;
  } finally {
    input.disabled = false;
  }
});
for (const b of document.querySelectorAll('[data-drop-ranking]'))
  b.addEventListener('click', () => {
    mode = b.dataset.dropRanking;
    for (const other of document.querySelectorAll('[data-drop-ranking]'))
      other.setAttribute('aria-pressed', String(other === b));
    renderBoards();
  });
document.addEventListener('ohp:authchange', () => {
  showMe(null);
  void refreshCommunity();
});
document.addEventListener('ohp:tabchange', (event) => {
  if (event.detail.tab === 'vladdrop-tab') void refreshCommunity();
});
setInterval(() => {
  if (!document.hidden && !$('vladdrop-view').hidden) void refreshCommunity();
}, 30000);
void refreshCommunity();
