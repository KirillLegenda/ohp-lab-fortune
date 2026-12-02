import { showSiteError } from './errors.js';

const $ = (id) => document.getElementById(id);
const dialog = $('auth-dialog');
const form = $('auth-form');
const submit = $('auth-submit');
let user = null;
let enabled = false;
let expiresAt = 0;
let pollTimer = null;
let checking = false;
let canceling = false;
let completing = false;

$('auth-birthDate').max = new Date().toISOString().slice(0, 10);
async function api(path, body) {
  const response = await fetch(`/api/auth/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error || 'Не удалось войти. Попробуй ещё раз.');
  return result;
}
function error(message) {
  $('auth-error').textContent = message;
  $('auth-error').hidden = !message;
  if (message) showSiteError(message);
}
function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = null;
}
function setUser(next) {
  user = next;
  $('auth-signed-in').hidden = !user;
  $('auth-signed-out').hidden = Boolean(user);
  $('account-label').textContent = user
    ? user.firstName
    : 'Войти через Telegram';
  $('account-button').classList.toggle('is-authenticated', Boolean(user));
  if (user) {
    stopPolling();
    expiresAt = 0;
    $('auth-pending').hidden = true;
    form.hidden = false;
    $('profile-name').textContent = `${user.firstName} ${user.lastName}`;
    $('profile-telegram').textContent = `@${user.telegramUsername}`;
    $('profile-birthDate').textContent = user.birthDate
      .split('-')
      .reverse()
      .join('.');
    for (const key of ['firstName', 'lastName', 'birthDate'])
      $(key).value = user[key];
  }
  document.dispatchEvent(
    new CustomEvent('ohp:authchange', { detail: { user } }),
  );
}
export const currentUser = () => user;
function pending(until, link) {
  expiresAt = until;
  form.hidden = true;
  $('auth-pending').hidden = false;
  $('auth-telegram-link').hidden = !link;
  if (link) $('auth-telegram-link').href = link;
  $('auth-pending-status').textContent = 'Ждём подтверждения…';
  stopPolling();
  void poll();
}
function resetPending() {
  stopPolling();
  expiresAt = 0;
  $('auth-pending').hidden = true;
  $('auth-telegram-link').removeAttribute('href');
  form.hidden = false;
  submit.disabled = !enabled;
  submit.querySelector('.btn-text').textContent = 'Продолжить в Telegram';
}
async function poll() {
  if (!expiresAt || checking || canceling) return;
  if (expiresAt <= Date.now()) {
    resetPending();
    error('Время подтверждения истекло. Начни вход заново.');
    return;
  }
  if (document.hidden) {
    pollTimer = setTimeout(poll, 2000);
    return;
  }
  checking = true;
  try {
    const result = await api('status');
    if (canceling || !expiresAt) return;
    if (result.status === 'approved') {
      completing = true;
      $('auth-cancel').disabled = true;
      const complete = await api('complete', {});
      if (!canceling) {
        setUser(complete.user);
        error('');
      }
      return;
    }
    if (result.status === 'consumed') {
      const session = await api('session');
      if (session.user) {
        setUser(session.user);
        error('');
      } else {
        resetPending();
        error('Этот вход уже завершён. Начни новый запрос.');
      }
      return;
    }
    if (['denied', 'expired'].includes(result.status)) {
      resetPending();
      error(
        result.status === 'denied'
          ? 'Вход отклонён в Telegram. Можно попробовать снова.'
          : 'Время подтверждения истекло. Начни вход заново.',
      );
      return;
    }
    $('auth-pending-status').textContent = 'Ждём подтверждения…';
  } catch (cause) {
    $('auth-pending-status').textContent =
      'Связь прервалась. Повторяем проверку…';
    showSiteError(cause);
  } finally {
    completing = false;
    $('auth-cancel').disabled = canceling;
    checking = false;
    if (expiresAt && !canceling) pollTimer = setTimeout(poll, 2000);
  }
}

$('account-button').addEventListener('click', () => {
  error('');
  if (!user && !expiresAt) {
    for (const key of ['firstName', 'lastName', 'birthDate']) {
      if (!form.elements[key].value) form.elements[key].value = $(key).value;
    }
  }
  dialog.showModal();
});
$('auth-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (event) => {
  const bounds = dialog.getBoundingClientRect();
  if (
    event.target === dialog &&
    (event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom)
  )
    dialog.close();
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!enabled || submit.disabled || !form.reportValidity()) return;
  error('');
  submit.disabled = true;
  submit.querySelector('.btn-text').textContent = 'Создаём запрос…';
  try {
    const result = await api('start', Object.fromEntries(new FormData(form)));
    pending(result.expiresAt, result.telegramUrl);
  } catch (cause) {
    error(
      cause.name === 'TimeoutError'
        ? 'Сервер не отвечает. Попробуй ещё раз.'
        : cause.message,
    );
  } finally {
    submit.disabled = !enabled;
    submit.querySelector('.btn-text').textContent = 'Продолжить в Telegram';
  }
});
$('auth-cancel').addEventListener('click', async () => {
  if (canceling || completing) return;
  canceling = true;
  $('auth-cancel').disabled = true;
  stopPolling();
  try {
    await api('cancel', {});
    resetPending();
    error('');
  } catch (cause) {
    error(cause.message);
    if (expiresAt) pollTimer = setTimeout(poll, 2000);
  } finally {
    canceling = false;
    $('auth-cancel').disabled = false;
  }
});
$('auth-logout').addEventListener('click', async () => {
  $('auth-logout').disabled = true;
  try {
    await api('logout', {});
    setUser(null);
    resetPending();
    form.reset();
    for (const key of ['firstName', 'lastName', 'birthDate']) $(key).value = '';
    error('');
  } catch (cause) {
    error(cause.message);
  } finally {
    $('auth-logout').disabled = false;
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && expiresAt) {
    stopPolling();
    void poll();
  }
});

async function initialize() {
  try {
    const session = await api('session');
    enabled = session.enabled;
    setUser(session.user);
    if (session.pending) pending(session.pending.expiresAt);
  } catch {
    // Prediction remains available if the account service is temporarily unavailable.
    enabled = false;
    showSiteError(
      'Не удалось проверить аккаунт. Обнови страницу или попробуй позже.',
    );
  }
  $('auth-unavailable').hidden = enabled;
  submit.disabled = !enabled;
}
export const authReady = initialize();
