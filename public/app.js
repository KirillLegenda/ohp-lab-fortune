import './auth.js';
import './vladdrop.js';
import { showSiteError } from './errors.js';

const $ = (id) => document.getElementById(id);
const form = $('prediction-form');
const button = $('predict-btn');
const panel = $('result-panel');
const errorBox = $('form-error');
const loading = $('loading-block');
const loadingLines = $('loading-lines');
const loadingFill = $('loading-progress-fill');
const copy = $('copy-btn');
const reducedMotion = window.matchMedia(
  '(prefers-reduced-motion: reduce)',
).matches;
let latest = null;
let busy = false;

const progressMessages = [
  '[INFO]  g++ -std=c++23 -Werror fate.cpp',
  '[INFO]  Ищем все объекты с истёкшим lifetime...',
  '[WARN]  Матвей уже сдал. Это не помогает.',
  '[INFO]  Святой Плюссер проверяет твои указатели...',
  '[WARN]  Влад Сергей нашёл новое уточнение к стандарту...',
  '[INFO]  Проверяем допсу на undefined behavior...',
  '[OK]    Приговор скомпилирован.',
];

function setError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
  showSiteError(message);
}
function clearError() {
  errorBox.hidden = true;
  errorBox.textContent = '';
}
function formatDate(iso) {
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${iso}T12:00:00Z`));
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function loadingUI() {
  loading.hidden = false;
  loadingLines.replaceChildren();
  loadingFill.style.width = '0%';
  $('status-pill').textContent = '● COMPILING';
  $('result-window-label').textContent = 'BUILDING';
  panel.classList.remove('is-ready');
  return (async () => {
    for (let i = 0; i < progressMessages.length; i++) {
      const line = document.createElement('div');
      line.className = /WARN/.test(progressMessages[i])
        ? 'log-warn'
        : /OK/.test(progressMessages[i])
          ? 'log-ok'
          : '';
      line.textContent = progressMessages[i];
      loadingLines.append(line);
      loadingFill.style.width = `${Math.round(((i + 1) / progressMessages.length) * 100)}%`;
      if (!reducedMotion) await sleep(225);
    }
  })();
}
function drawResult(result) {
  latest = result;
  panel.dataset.mood = result.mood;
  panel.classList.add('is-ready');
  $('status-pill').textContent = '● ' + result.code;
  $('result-window-label').textContent = 'COMPILED';
  $('meter').style.setProperty('--chance', result.percent);
  $('percentage').replaceChildren(
    document.createTextNode(String(result.percent)),
  );
  const suffix = document.createElement('small');
  suffix.textContent = '%';
  $('percentage').append(suffix);
  $('meter-below').textContent = result.isPlusGod
    ? 'GOD OF C++'
    : result.isMatvey
      ? 'MATVEY MODE'
      : 'OHP::PROBABILITY';
  $('verdict-tag').textContent = `// ${result.mark}`;
  $('verdict').textContent = result.verdict;
  $('description').textContent = result.description;
  $('boss-quote').textContent = result.bossQuote;
  $('diagnosis').textContent = result.diagnosis;
  $('dops').textContent = `${result.fictitiousDops} шт.`;
  $('meme-image').src = result.meme.src;
  $('meme-image').alt = result.meme.alt;
  $('meme-caption').textContent = result.meme.caption;
  drawQuestion(result.question);
  $('ticket-label').textContent =
    `ЛАБА #${result.labNumber} · ${formatDate(result.examDate)} · HASH #${result.ticket}`;
  $('result-details').hidden = false;
  copy.hidden = false;
  loading.hidden = true;
  if (window.matchMedia('(max-width: 850px)').matches) {
    panel.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  }
}

function drawQuestion(question) {
  // Each new result starts with a closed answer, including a repeat of the same prediction.
  $('question-answer').open = false;
  $('question-title').textContent = question.title;
  $('question-topic').textContent = question.topic;
  $('question-prompt').textContent = question.prompt;
  $('question-code').textContent = question.code;
  $('question-explanation').replaceChildren(
    ...question.answer.map((text) => {
      const paragraph = document.createElement('p');
      paragraph.textContent = text;
      return paragraph;
    }),
  );
  $('question-references').replaceChildren(
    ...question.references.map((reference) => {
      const link = document.createElement('a');
      link.textContent = reference.label;
      link.href = reference.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      return link;
    }),
  );
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  clearError();
  if (!form.reportValidity()) return;
  const values = Object.fromEntries(new FormData(form));
  if (values.birthDate > values.examDate) {
    setError('Сдача раньше рождения? Ну это уже undefined behavior.');
    return;
  }
  busy = true;
  button.disabled = true;
  button.querySelector('.btn-text').textContent = 'Компилируем судьбу...';
  $('result-details').hidden = true;
  copy.hidden = true;
  latest = null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  const animation = loadingUI();
  try {
    const response = await fetch('/api/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values),
      signal: controller.signal,
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error || 'Сервер не принял анкету.');
    await animation;
    drawResult(result);
  } catch (error) {
    await animation;
    loading.hidden = true;
    $('status-pill').textContent = '● ERROR';
    $('result-window-label').textContent = 'FAILED';
    setError(
      error.name === 'AbortError'
        ? 'Сервер не отвечает. Повтори попытку.'
        : error.message || 'Сеть отвалилась.',
    );
  } finally {
    clearTimeout(timeout);
    busy = false;
    button.disabled = false;
    button.querySelector('.btn-text').textContent = 'Скомпилировать судьбу';
  }
});

copy.addEventListener('click', async () => {
  if (!latest) return;
  const message = `OHP.EXE // Лаба #${latest.labNumber} (${formatDate(latest.examDate)})\nШанс: ${latest.percent}%\n${latest.verdict}\n${latest.description}\nПротокол: #${latest.ticket}\nВопрос: ${latest.question.title}\n${latest.question.prompt}\nОракул: ${location.origin}`;
  try {
    await navigator.clipboard.writeText(message);
    copy.textContent = 'СКОПИРОВАНО ✓';
    setTimeout(() => {
      copy.textContent = 'КОПИРОВАТЬ РЕЗУЛЬТАТ ↗';
    }, 1700);
  } catch {
    setError('Не удалось скопировать. Проверь доступ к буферу обмена.');
  }
});

const tabs = [$('oracle-tab'), $('vladdrop-tab')];
function selectTab(tab) {
  for (const item of tabs) {
    const selected = item === tab;
    item.setAttribute('aria-selected', String(selected));
    item.tabIndex = selected ? 0 : -1;
    $(item.getAttribute('aria-controls')).hidden = !selected;
  }
  const hash = tab.id === 'oracle-tab' ? '' : `#${tab.id.replace('-tab', '')}`;
  if (window.location.hash !== hash)
    history.replaceState(
      null,
      '',
      `${location.pathname}${location.search}${hash}`,
    );
  document.dispatchEvent(
    new CustomEvent('ohp:tabchange', { detail: { tab: tab.id } }),
  );
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? tabs[0]
        : event.key === 'End'
          ? tabs.at(-1)
          : tabs[
              (index + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) %
                tabs.length
            ];
    selectTab(next);
    next.focus();
  });
});
const initialTab = tabs.find(
  (tab) => `#${tab.id.replace('-tab', '')}` === location.hash,
);
if (initialTab) selectTab(initialTab);
