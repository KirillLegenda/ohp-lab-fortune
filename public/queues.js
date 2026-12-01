import { currentUser } from './auth.js';
import { showSiteError } from './errors.js';

const $ = id => document.getElementById(id);
let queues = [];
let selectedId = 'op';
let selected = null;
let entries = [];
let canManage = false;
let today = '';
let revision = 0;
let mutating = false;
let loading = false;
let confirmHandler = null;
const canAccess = () => Boolean(currentUser()?.permissions?.queues);
const visible = () => !$('queues-view').hidden;
const dateText = date => new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
async function api(path = '', options = {}) {
  const response = await fetch(`/api/queues${path}`, {
    ...options, credentials: 'same-origin', cache: 'no-store',
    headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(12000)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось обновить очередь.');
  return data;
}
function notice(message) {
  $('queue-notice').textContent = message;
  $('queue-notice').hidden = !message;
}
function gate() {
  const allowed = canAccess();
  $('queues-content').hidden = !allowed;
  $('queues-access-gate').hidden = allowed;
  $('queue-create-button').hidden = !allowed || !canManage;
  const signedIn = Boolean(currentUser());
  $('queues-gate-title').textContent = signedIn ? 'Доступ к очередям закрыт' : 'Сначала представься';
  $('queues-gate-message').textContent = signedIn
    ? 'Твой Telegram-ник не входит в список участников группы. Оракул остаётся доступным.'
    : 'Войди через Telegram. Очереди доступны участникам группы.';
  $('queues-login-button').hidden = signedIn;
  if (!allowed) {
    revision++;
    queues = []; entries = []; selected = null;
    $('queue-tabs').replaceChildren();
    $('queue-entries').replaceChildren();
    $('my-queues-cards').replaceChildren();
    $('my-queues-count').textContent = '—';
    $('grade-sync-status').textContent = '';
    $('grade-sync-status').hidden = true;
    for (const id of ['queue-create-dialog', 'queue-join-dialog', 'queue-confirm-dialog']) $(id).close();
  }
}
function renderMyQueues(data) {
  $('my-queues-count').textContent = String(data.entries.length);
  $('my-queues-empty').hidden = data.entries.length > 0;
  const nodes = data.entries.map(entry => {
    const card = element('button', `my-queue-card${entry.isPast ? ' is-past' : ''}`);
    card.type = 'button'; card.dataset.queueId = entry.queueId;
    const top = element('span', 'my-queue-top');
    top.append(element('span', 'my-queue-kind', entry.kind === 'event' ? 'МЕРОПРИЯТИЕ' : 'ПРЕДМЕТ'), element('span', 'my-queue-open', 'Открыть ↗'));
    card.append(top, element('strong', 'my-queue-title', entry.queueTitle), element('span', 'my-queue-work', entry.workLabel));
    if (entry.workDetails) card.append(element('span', 'my-queue-details', entry.workDetails));
    const bottom = element('span', 'my-queue-bottom');
    const position = element('span', 'my-queue-place');
    position.append(element('small', '', 'ТВОЁ МЕСТО'), element('strong', '', `№${entry.position}`), element('small', '', `из ${entry.total}`));
    const date = element('span', 'my-queue-date');
    date.append(element('small', '', entry.isPast ? 'МЕРОПРИЯТИЕ ПРОШЛО' : entry.subject === 'op' ? 'РАСЧЁТНАЯ ДАТА' : 'ДАТА'));
    if (entry.examDate) {
      const time = element('time', '', new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${entry.examDate}T12:00:00Z`)));
      time.dateTime = entry.examDate; date.append(time);
    } else date.append(element('span', '', 'Пока не назначена'));
    if (entry.chance !== null) date.append(element('span', 'my-queue-chance', `Шанс сдачи: ${entry.chance}%`));
    bottom.append(position, date); card.append(bottom);
    card.addEventListener('click', () => {
      if (mutating) return;
      selectedId = entry.queueId;
      void refresh().then(() => {
        if (!canAccess()) return;
        $('queue-detail').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      });
    });
    return card;
  });
  $('my-queues-cards').replaceChildren(...nodes);
}
function renderGradeStatus(data) {
  const status = $('grade-sync-status');
  status.hidden = !data.enabled;
  if (!data.enabled) return;
  status.classList.toggle('has-error', data.sources.some(source => source.error));
  const lines = data.sources.map(source => {
    const checked = source.lastSuccessAt ? new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow'
    }).format(new Date(source.lastSuccessAt)) : null;
    const text = source.error
      ? `${source.title}: сверка не выполнена. ${source.error}${checked ? ` Последняя успешная — ${checked} МСК.` : ''}`
      : `${source.title}: ${checked ? `проверено ${checked} МСК.` : 'первый снимок ещё не сохранён.'}`;
    return element('span', `grade-source-status${source.error ? ' has-error' : ''}`, text);
  });
  status.replaceChildren(element('span', 'grade-source-status', 'Сверка ведомостей каждый день в 00:00 МСК.'), ...lines);
}
function renderTabs() {
  const nodes = queues.map(queue => {
    const button = element('button', 'queue-tab');
    button.type = 'button';
    button.id = `queue-tab-${queue.id}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(queue.id === selectedId));
    button.setAttribute('aria-controls', 'queue-detail');
    button.tabIndex = queue.id === selectedId ? 0 : -1;
    const copy = element('span', 'queue-tab-copy');
    copy.append(element('strong', '', queue.title), element('small', '', queue.kind === 'event' ? dateText(queue.eventDate) : queue.subject === 'op' ? 'C++ / СРЕДА' : 'ПРЕДМЕТ'));
    button.append(copy, element('span', 'queue-tab-count', String(queue.count)));
    button.addEventListener('click', () => { if (!mutating) { selectedId = queue.id; void refresh(); } });
    button.addEventListener('keydown', event => {
      if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || mutating) return;
      event.preventDefault();
      const index = queues.findIndex(item => item.id === queue.id);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? queues.length - 1 :
        (index + (['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1) + queues.length) % queues.length;
      selectedId = queues[next].id;
      void refresh().then(() => $(`queue-tab-${selectedId}`)?.focus());
    });
    return button;
  });
  $('queue-tabs').replaceChildren(...nodes);
  $('queue-detail').setAttribute('aria-labelledby', `queue-tab-${selectedId}`);
}
function renderDetail(data) {
  selected = data.queue;
  entries = data.entries;
  canManage = data.canManage;
  const mine = entries.find(entry => entry.mine);
  const passed = Boolean(selected.eventDate && selected.eventDate < today);
  $('queue-title').textContent = selected.title;
  $('queue-kind').textContent = selected.kind === 'event' ? 'СПЕЦМЕРОПРИЯТИЕ' : 'ПРЕДМЕТ';
  $('queue-schedule').textContent = data.schedule
    ? `По средам · 7 человек за сдачу · ближайшая ${dateText(data.schedule.nextDate)}. Дата и шанс обновляются при изменении очереди.`
    : selected.eventDate ? `${dateText(selected.eventDate)}${passed ? ' · мероприятие прошло, запись закрыта' : ''}` : 'Порядок записи определяет порядок вызова.';
  $('queue-my-status').textContent = mine ? `Твоё место — №${mine.position}${mine.examDate ? ` · ${dateText(mine.examDate)}` : ''}` : passed ? 'Запись завершена' : 'Ты ещё не в очереди';
  $('queue-join-button').hidden = Boolean(mine) || passed;
  $('queue-leave-button').hidden = !mine;
  $('queue-empty-state').hidden = entries.length > 0;
  $('queue-count').textContent = `В очереди: ${entries.length}`;
  $('queue-archive-button').hidden = !canManage || selected.kind !== 'event';
  $('queue-create-button').hidden = !canManage;
  $('queue-sync').textContent = '● ОБНОВЛЕНО';
  const nodes = entries.map(entry => {
    const row = element('li', `queue-entry${entry.mine ? ' is-mine' : ''}`);
    row.dataset.entryId = entry.id;
    const position = element('div', 'queue-position', String(entry.position).padStart(2, '0'));
    const person = element('div', 'queue-person');
    const name = element('strong', '', `${entry.firstName} ${entry.lastName}`);
    if (entry.mine) name.append(element('span', 'queue-you', 'ТЫ'));
    const telegram = element('a', '', `@${entry.telegramUsername}`);
    telegram.href = `https://t.me/${encodeURIComponent(entry.telegramUsername)}`;
    telegram.target = '_blank'; telegram.rel = 'noopener noreferrer';
    person.append(name, telegram);
    const work = element('div', 'queue-work');
    work.append(element('span', 'queue-work-label', entry.workLabel));
    if (entry.workDetails) work.append(element('p', '', entry.workDetails));
    const forecast = element('div', 'queue-forecast');
    if (entry.chance !== null) {
      const chance = element('strong', 'queue-chance', `${entry.chance}%`);
      chance.dataset.level = entry.chance < 36 ? 'danger' : entry.chance < 76 ? 'warning' : 'good';
      forecast.append(chance, element('span', '', 'шанс сдачи'));
    }
    if (entry.chancePending) forecast.append(element('span', '', 'Шанс появится после входа участника'));
    if (entry.examDate) forecast.append(element('time', '', dateText(entry.examDate)));
    const actions = element('div', 'queue-entry-actions');
    if (canManage) {
      const done = element('button', 'queue-done', 'Сдал ✓');
      done.type = 'button';
      done.setAttribute('aria-label', `Отметить сдачу: ${entry.firstName} ${entry.lastName}`);
      done.addEventListener('click', () => confirmation('Работа сдана?', `${entry.firstName} ${entry.lastName} · ${entry.workLabel}. Запись уйдёт из очереди, остальные подвинутся вперёд.`, async () => {
        await api(`/${selected.id}/entries/${entry.id}/complete`, { method: 'POST', body: '{}' });
        notice('Сдача отмечена. Очередь продвинулась.');
      }));
      actions.append(done);
    }
    row.append(position, person, work, forecast, actions);
    return row;
  });
  $('queue-entries').replaceChildren(...nodes);
}
async function refresh({ quiet = false } = {}) {
  if (!canAccess() || !visible()) return;
  const requestRevision = ++revision;
  const id = selectedId;
  loading = true;
  $('queue-detail').setAttribute('aria-busy', 'true');
  if (!quiet) $('queue-sync').textContent = 'ОБНОВЛЯЕМ…';
  try {
    const [list, mine, grades] = await Promise.all([api(), api('/mine'), api('/grade-sync')]);
    if (requestRevision !== revision || !canAccess()) return;
    queues = list.queues; canManage = list.canManage; today = list.today;
    $('queue-event-date').min = today;
    if (!queues.some(queue => queue.id === id)) selectedId = queues[0]?.id || 'op';
    const detail = await api(`/${selectedId}`);
    if (requestRevision !== revision || !canAccess()) return;
    renderTabs(); renderDetail(detail); renderMyQueues(mine); renderGradeStatus(grades);
  } catch (error) {
    if (requestRevision === revision) {
      $('queue-sync').textContent = 'СВЯЗЬ ПОТЕРЯНА';
      showSiteError(error);
    }
  } finally {
    if (requestRevision === revision) { loading = false; $('queue-detail').setAttribute('aria-busy', 'false'); }
  }
}
async function mutate(dialogId, operation) {
  if (mutating) return;
  mutating = true;
  const dialog = $(dialogId);
  dialog.dataset.busy = 'true';
  const buttons = [...dialog.querySelectorAll('button')];
  buttons.forEach(button => button.disabled = true);
  try {
    await operation();
    dialog.close();
    await refresh();
  } catch (error) { showSiteError(error); }
  finally { mutating = false; dialog.dataset.busy = 'false'; buttons.forEach(button => button.disabled = false); }
}
function confirmation(title, message, action) {
  if (mutating || !selected) return;
  $('queue-confirm-title').textContent = title;
  $('queue-confirm-message').textContent = message;
  confirmHandler = action;
  $('queue-confirm-dialog').showModal();
}
function updateWorkFields() {
  const lab = $('queue-work-type').value === 'lab';
  $('queue-lab-field').hidden = !lab;
  $('queue-lab-number').required = lab;
  $('queue-work-details').required = !lab;
  $('queue-work-details-label').textContent = lab ? 'Комментарий — по желанию' : 'Что именно сдаёшь?';
  $('queue-work-details').placeholder = lab ? 'Например, пересдача второй части' : 'Например, ДЗ №3 по отношениям';
}
$('queues-login-button').addEventListener('click', () => $('account-button').click());
$('queue-refresh').addEventListener('click', () => { if (!mutating) void refresh(); });
$('queue-join-button').addEventListener('click', () => {
  if (!selected || mutating || loading) return;
  $('queue-join-form').reset(); updateWorkFields();
  $('queue-join-subtitle').textContent = selected.title;
  $('queue-join-dialog').showModal();
});
$('queue-work-type').addEventListener('change', updateWorkFields);
$('queue-join-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!selected || !$('queue-join-form').reportValidity()) return;
  const data = Object.fromEntries(new FormData(event.currentTarget));
  const id = selected.id;
  void mutate('queue-join-dialog', async () => {
    await api(`/${id}/join`, { method: 'POST', body: JSON.stringify(data) });
    notice('Ты в очереди. Место занято, судьба уведомлена.');
  });
});
$('queue-leave-button').addEventListener('click', () => {
  if (!selected) return;
  const id = selected.id;
  confirmation('Покинуть очередь?', 'Твоё место освободится. При повторной записи ты окажешься в конце.', async () => {
    await api(`/${id}/leave`, { method: 'POST', body: '{}' });
    notice('Ты вышел из очереди.');
  });
});
$('queue-create-button').addEventListener('click', () => {
  if (mutating) return;
  $('queue-create-form').reset();
  $('queue-event-date').min = today;
  $('queue-create-dialog').showModal();
});
$('queue-create-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!$('queue-create-form').reportValidity()) return;
  const data = Object.fromEntries(new FormData(event.currentTarget));
  void mutate('queue-create-dialog', async () => {
    const result = await api('', { method: 'POST', body: JSON.stringify(data) });
    selectedId = result.queue.id;
    notice('Очередь мероприятия создана.');
  });
});
$('queue-archive-button').addEventListener('click', () => {
  if (!selected) return;
  const id = selected.id;
  confirmation('Закрыть очередь?', `${selected.title}: запись закроется, а очередь исчезнет из списка. История записей сохранится.`, async () => {
    await api(`/${id}`, { method: 'DELETE' });
    selectedId = 'op'; notice('Очередь закрыта.');
  });
});
$('queue-confirm-button').addEventListener('click', () => { if (confirmHandler) void mutate('queue-confirm-dialog', confirmHandler); });
document.querySelectorAll('[data-close-dialog]').forEach(button => button.addEventListener('click', () => {
  const dialog = $(button.dataset.closeDialog);
  if (dialog.dataset.busy !== 'true') dialog.close();
}));
for (const id of ['queue-create-dialog', 'queue-join-dialog', 'queue-confirm-dialog']) {
  $(id).addEventListener('cancel', event => { if ($(id).dataset.busy === 'true') event.preventDefault(); });
}
document.addEventListener('ohp:authchange', () => { gate(); if (canAccess() && visible()) void refresh(); });
document.addEventListener('ohp:tabchange', () => { if (visible()) { gate(); void refresh(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && visible() && canAccess()) void refresh({ quiet: true }); });
setInterval(() => {
  const dialogOpen = document.querySelector('dialog[open]');
  if (canAccess() && visible() && !document.hidden && !mutating && !loading && !dialogOpen && !document.activeElement?.closest('#queue-entries, #queue-tabs, #my-queues-cards')) void refresh({ quiet: true });
}, 15000);
gate();
