import { GRADE_ROSTER } from './grade-roster.js';
import { GradeSheetError, parseGradeSheet, changedGradeFields } from './sheet-grades.js';
import { moscowDate } from './dates.js';

export const GRADE_SOURCES = [
  { id: 'op-m3103', subject: 'op', title: 'Основы программирования', group: 'M3103',
    spreadsheetId: 'EXAMPLE_SHEET_0', gid: '989910509' },
  { id: 'discrete-m3103', subject: 'discrete', title: 'Дискретная математика', group: 'M3103',
    spreadsheetId: 'EXAMPLE_SHEET_1', gid: '499068140',
    retiredColumns: ['test:1', 'test:2', 'test:3', 'test:4'] },
  { id: 'algorithms-m3103', subject: 'algorithms', title: 'Алгоритмы', group: 'M3103',
    spreadsheetId: 'EXAMPLE_SHEET_2', gid: '1912560175' }
];
export const GRADE_SOURCE = GRADE_SOURCES.find(source => source.subject === 'algorithms');
const enabled = env => env.GRADE_SYNC_ENABLED === 'true';
const ownerCondition = `EXISTS (SELECT 1 FROM grade_sync_state WHERE source_id = ? AND lock_owner = ?)`;
export async function fetchGradeSheet(fetcher = fetch, source = GRADE_SOURCE) {
  const url = `https://docs.google.com/spreadsheets/d/${source.spreadsheetId}/export?format=csv&gid=${source.gid}`;
  let response;
  try { response = await fetcher(url, { redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(12000) }); }
  catch { throw new GradeSheetError('Не удалось загрузить ведомость. Очередь не изменена.'); }
  if (!response.ok || !/text\/csv/i.test(response.headers.get('content-type') || '')) throw new GradeSheetError('Ведомость недоступна. Очередь не изменена.');
  const reader = response.body?.getReader();
  if (!reader) throw new GradeSheetError('Ведомость пуста.');
  const chunks = []; let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 2_000_000) { await reader.cancel(); throw new GradeSheetError('Ведомость слишком большая.'); }
    chunks.push(value);
  }
  const all = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; }
  return parseGradeSheet(new TextDecoder().decode(all), source.group, source.subject);
}
export function validateRoster(sheet, bindings = GRADE_ROSTER) {
  if (!bindings.length || new Set(bindings.map(([username]) => username.toLowerCase())).size !== bindings.length || new Set(bindings.map(([, id]) => id)).size !== bindings.length) {
    throw new GradeSheetError('Привязки участников неоднозначны.');
  }
  for (const [, id] of bindings) if (!sheet.students.has(id)) throw new GradeSheetError('В ведомости отсутствует привязанный участник M3103. Очередь не изменена.');
}
export async function gradeSyncStatus(env) {
  if (!enabled(env)) return { enabled: false };
  const rows = await env.DB.prepare('SELECT * FROM grade_sync_state').all();
  const state = new Map(rows.results.map(row => [row.source_id, row]));
  return { enabled: true, time: '00:00', timezone: 'Europe/Moscow', sources: GRADE_SOURCES.map(source => {
    const row = state.get(source.id);
    return { subject: source.subject, title: source.title,
      lastSuccessAt: row?.last_success_at ? row.last_success_at * 1000 : null,
      lastAttemptAt: row?.last_attempt_at ? row.last_attempt_at * 1000 : null,
      error: row?.last_error || null, completedCount: row?.completed_count || 0 };
  }) };
}
export async function runAllGradeSyncs(env, options = {}) {
  if (!enabled(env) || !env.DB) return { enabled: false };
  // Each source commits independently, so an unavailable sheet cannot block the others.
  const results = await Promise.allSettled(GRADE_SOURCES.map(source => runGradeSync(env, { ...options, source })));
  const failed = GRADE_SOURCES.filter((_, index) => results[index].status === 'rejected');
  if (failed.length) throw new GradeSheetError(`Не выполнена сверка: ${failed.map(source => source.title).join(', ')}. Подробности доступны в статусе ведомостей.`);
  return { enabled: true, sources: results.map((result, index) => ({ subject: GRADE_SOURCES[index].subject, ...result.value })) };
}
export async function runGradeSync(env, { now = new Date(), fetcher = fetch, bindings = GRADE_ROSTER, source: config = GRADE_SOURCE } = {}) {
  if (!enabled(env) || !env.DB) return { enabled: false };
  const source = config.id, started = Math.floor(now.getTime() / 1000), day = moscowDate(now), run = crypto.randomUUID();
  const lock = await env.DB.prepare(`INSERT INTO grade_sync_state (source_id, last_attempt_at, lock_owner, lock_until)
    VALUES (?, ?, ?, ?) ON CONFLICT(source_id) DO UPDATE SET last_attempt_at = excluded.last_attempt_at,
    lock_owner = excluded.lock_owner, lock_until = excluded.lock_until
    WHERE grade_sync_state.lock_until <= ? AND grade_sync_state.last_run_day <> ?`)
    .bind(source, started, run, started + 120, started, day).run();
  if (!lock.meta.changes) return { skipped: true };
  try {
    const sheet = await fetchGradeSheet(fetcher, config);
    validateRoster(sheet, bindings);
    const previousRows = await env.DB.prepare('SELECT student_id, scores_json FROM grade_snapshots WHERE source_id = ?').bind(source).all();
    const previous = new Map(previousRows.results.map(row => [row.student_id, JSON.parse(row.scores_json)]));
    const previousColumns = new Set([...previous.values()].flatMap(scores => Object.keys(scores)));
    // Retain the homework baseline when old snapshots still contain the retired Test fields.
    // Other missing columns must continue to fail rather than silently reset comparisons.
    const retiredColumns = new Set(config.retiredColumns || []);
    if ([...previousColumns].some(column => !sheet.columns.includes(column) && !retiredColumns.has(column))) {
      throw new GradeSheetError('В ведомости пропали отслеживаемые столбцы работ. Очередь не изменена.');
    }
    const changes = new Map([...sheet.students].map(([id, row]) => [id, changedGradeFields(previous.get(id), row.scores)]).filter(([, fields]) => fields.length));
    const users = await env.DB.prepare(`SELECT e.id, e.telegram_id, coalesce(u.telegram_username, e.imported_username) AS telegram_username
      FROM queue_entries e LEFT JOIN users u ON u.telegram_id = e.telegram_id
      JOIN queues q ON q.id = e.queue_id WHERE q.id = ? AND q.archived_at IS NULL AND e.status = 'waiting' AND e.created_at <= ?`).bind(config.subject, started).all();
    const roster = new Map(bindings.map(([username, id]) => [username.toLowerCase(), id]));
    const statements = [];
    for (const entry of users.results) {
      const studentId = roster.get(entry.telegram_username.toLowerCase());
      const fields = changes.get(studentId);
      if (!fields) continue;
      statements.push(env.DB.prepare(`INSERT OR IGNORE INTO grade_completions (entry_id, source_id, student_id, changed_fields_json, completed_at, run_id)
        SELECT e.id, ?, ?, ?, ?, ? FROM queue_entries e LEFT JOIN users u ON u.telegram_id = e.telegram_id
        WHERE e.id = ? AND e.queue_id = ? AND e.status = 'waiting'
        AND lower(coalesce(u.telegram_username, e.imported_username)) = ? AND ${ownerCondition}`)
        .bind(source, studentId, JSON.stringify(fields), started, run, entry.id, config.subject, entry.telegram_username.toLowerCase(), source, run));
      statements.push(env.DB.prepare(`UPDATE queue_entries SET status = 'completed', finished_at = ? WHERE id = ? AND status = 'waiting'
        AND EXISTS (SELECT 1 FROM grade_completions WHERE entry_id = ? AND run_id = ?) AND ${ownerCondition}`)
        .bind(started, entry.id, entry.id, run, source, run));
    }
    const completionStatementCount = statements.length;
    statements.push(env.DB.prepare(`DELETE FROM grade_snapshots WHERE source_id = ? AND ${ownerCondition}`).bind(source, source, run));
    for (const [id, row] of sheet.students) statements.push(env.DB.prepare(`INSERT INTO grade_snapshots (source_id, student_id, scores_json, captured_at)
      SELECT ?, ?, ?, ? WHERE ${ownerCondition}`).bind(source, id, JSON.stringify(row.scores), started, source, run));
    statements.push(env.DB.prepare(`UPDATE grade_sync_state SET last_success_at = ?, last_run_day = ?, last_error = '',
      completed_count = (SELECT count(*) FROM grade_completions WHERE run_id = ?), changed_students = ?, snapshot_count = ?, lock_owner = '', lock_until = 0
      WHERE source_id = ? AND lock_owner = ?`).bind(started, day, run, changes.size, sheet.students.size, source, run));
    const results = await env.DB.batch(statements);
    if (!results.at(-1).meta.changes) throw new GradeSheetError('Сверка уже выполняется другим запросом.');
    return { baseline: previous.size === 0, changedStudents: changes.size,
      completed: results.filter((_, index) => index < completionStatementCount && index % 2 === 1).reduce((sum, result) => sum + result.meta.changes, 0) };
  } catch (error) {
    const message = error instanceof GradeSheetError ? error.message : 'Сверка ведомости не выполнена. Очередь не изменена.';
    await env.DB.prepare("UPDATE grade_sync_state SET last_error = ?, lock_owner = '', lock_until = 0 WHERE source_id = ? AND lock_owner = ?").bind(message, source, run).run();
    throw new GradeSheetError(message);
  }
}
