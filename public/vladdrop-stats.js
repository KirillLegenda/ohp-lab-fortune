import { CASES } from './vladdrop-core.js';
const prefix = 'ohp.vladdrop.pending-spin.';
const cases = new Set(CASES.map((item) => item.id));
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const memory = new Map();
const totalNode = document.getElementById('drop-global-total');
const noteNode = document.getElementById('drop-global-note');
const format = new Intl.NumberFormat('ru-RU');
let busy = false;
let knownTotal = null;
let retry;

function display(data) {
  if (!Number.isSafeInteger(data.total) || data.total < 0)
    throw new Error('Invalid counter');
  knownTotal = Math.max(knownTotal ?? 0, data.total);
  totalNode.textContent = format.format(knownTotal);
  noteNode.textContent = 'С начала общего учёта';
}
async function request(body) {
  const response = await fetch('/api/vladdrop/spins', {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Counter unavailable');
  display(await response.json());
}
function pending() {
  const items = new Map(memory);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const item = JSON.parse(localStorage.getItem(key));
        if (
          item &&
          typeof item.id === 'string' &&
          uuid.test(item.id) &&
          key === prefix + item.id &&
          cases.has(item.caseId)
        )
          items.set(item.id, item);
      } catch {
        /* Unrelated storage corruption must not interrupt opening a case. */
      }
    }
  } catch {
    /* A private browser may only keep the current page's queue. */
  }
  return [...items.values()];
}
async function sync() {
  if (busy) return;
  busy = true;
  let failed = false;
  clearTimeout(retry);
  try {
    const items = pending();
    for (const item of items.slice(0, 200)) {
      await request(item);
      memory.delete(item.id);
      try {
        localStorage.removeItem(prefix + item.id);
      } catch {}
    }
    if (!items.length) await request();
    if (items.length > 200) retry = setTimeout(sync, 1000);
  } catch {
    failed = true;
    noteNode.textContent = 'Нет связи · обновим счётчик позже';
    retry = setTimeout(sync, 15000);
  } finally {
    busy = false;
    // A new spin can arrive while an earlier GET/POST is still in flight.
    if (!failed && pending().length) retry = setTimeout(sync, 250);
  }
}
export function recordSpin(caseId) {
  try {
    const item = { id: crypto.randomUUID(), caseId };
    memory.set(item.id, item);
    try {
      localStorage.setItem(prefix + item.id, JSON.stringify(item));
    } catch {}
    // Counting is independent of the roulette and never blocks a local drop.
    void sync();
  } catch {
    noteNode.textContent = 'Не удалось обновить общий счётчик';
  }
}
document.addEventListener('ohp:tabchange', (event) => {
  if (event.detail.tab === 'vladdrop-tab') void sync();
});
document.addEventListener('ohp:spinrecorded', (event) => {
  display(event.detail);
});
window.addEventListener('online', () => {
  void sync();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void sync();
});
setInterval(() => {
  if (!document.hidden && !document.getElementById('vladdrop-view').hidden)
    void sync();
}, 30000);
void sync();
