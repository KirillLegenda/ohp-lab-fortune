// One-time import preparation. Input and generated SQL stay private in .wrangler.
import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { GRADE_ROSTER } from '../src/grade-roster.js';
import { QUEUE_USERNAMES } from '../src/access.js';
import { validateWork } from '../src/queues.js';

export const QUEUE_IMPORT_SOURCE = 'https://docs.google.com/spreadsheets/d/EXAMPLE_SHEET_3/edit';
export const QUEUE_IMPORT_BATCH = 'sheets:EXAMPLE_SHEET_3:initial-active-v1';
const subjects = [['Основы программирования', 'op'], ['АиСД', 'algorithms'], ['Дискретная математика', 'discrete']];
const emptySubjects = ['Математический анализ', 'Линейная алгебра', 'ИСРПО'];
const clean = value => String(value ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ');
const username = value => clean(value).replace(/^@/, '').toLowerCase();
const quote = value => value === null ? 'NULL' : typeof value === 'number' ? String(value) : "'" + value.replaceAll("'", "''") + "'";
const rowValues = cells => Object.fromEntries(Object.entries(cells).map(([key, value]) => {
  if (!/^[A-Z]+\d+$/.test(key)) throw new Error('Invalid workbook cell.');
  return [key.replace(/\d+$/, ''), clean(value)];
}));

export function importWork(value) {
  const text = clean(value);
  const lab = text.match(/^(?:лр|lab|lb)[.\s-]*([1-9]\d?)(?=$|\s*\+)/iu);
  if (lab) return validateWork({ workType: 'lab', labNumber: Number(lab[1]), workDetails: text.includes('+') ? text : '' });
  if (/^(?:дз|dz)[.\s-]*\d+$/iu.test(text)) return validateWork({ workType: 'homework', workDetails: text });
  return validateWork({ workType: 'other', workDetails: text || 'Работа не указана в исходной таблице' });
}

// Input is a private XLSX extraction: { sheetName: [{ A4: '…', B4: '…' }, …] }.
// Match the supplied username/ISU roster, never editable profile names.
export function parseQueueWorkbook(workbook) {
  if (!workbook || typeof workbook !== 'object' || !Array.isArray(workbook['Студенты'])) throw new Error('Student roster missing.');
  const bindings = new Map(GRADE_ROSTER), students = new Map();
  for (const cells of workbook['Студенты']) {
    const row = rowValues(cells);
    if (!row.B?.startsWith('@')) continue;
    const nick = username(row.B), parts = row.A.split(' ');
    if (students.has(nick) || !QUEUE_USERNAMES.has(nick) || bindings.get(nick) !== row.D || parts.length < 2 || parts.some(part => !/^[\p{L}\p{M}'’\-]+$/u.test(part))) {
      throw new Error('Student roster differs from the confirmed username/ISU bindings.');
    }
    students.set(nick, { firstName: parts[1], lastName: parts[0], fullName: row.A });
  }
  if (students.size !== bindings.size) throw new Error('Student roster incomplete.');
  const overview = new Map((workbook['Обзор'] || []).map(rowValues).map(row => [row.A, row]));
  for (const name of emptySubjects) {
    if (!Array.isArray(workbook[name]) || Number(overview.get(name)?.B) !== 0 || workbook[name].map(rowValues).some(row => ['Ожидает', 'Вызван'].includes(row.G))) {
      throw new Error('An additional subject contains entries; review it before importing.');
    }
  }
  const entries = [], keys = new Set();
  for (const [title, queueId] of subjects) {
    if (!Array.isArray(workbook[title])) throw new Error('Subject sheet missing.');
    const rows = workbook[title].map(rowValues);
    if (!rows.some(row => row.D === 'TELEGRAM' && row.E === 'РАБОТА' && row.G === 'СТАТУС')) throw new Error('Unexpected subject headers.');
    let position = 0;
    const seen = new Set();
    for (const row of rows) {
      if (!['Ожидает', 'Вызван'].includes(row.G)) continue;
      const nick = username(row.D), person = students.get(nick), key = `${QUEUE_IMPORT_BATCH}:${queueId}:${row.B}`;
      if (!person || person.fullName !== row.C || seen.has(nick) || keys.has(key) || !row.B || Number(row.A) !== ++position) {
        throw new Error('Ambiguous participant, duplicate, source ID or queue order.');
      }
      seen.add(nick); keys.add(key);
      entries.push({ queueId, position, key, username: nick, firstName: person.firstName, lastName: person.lastName, ...importWork(row.E) });
    }
    if (Number(overview.get(title)?.B) !== position) throw new Error('Overview and subject queue counts differ.');
  }
  if (!entries.length) throw new Error('No active entries to import.');
  return entries;
}

export function createQueueImportSql(entries, now = new Date()) {
  const timestamp = Math.floor(now.getTime() / 1000), batch = quote(QUEUE_IMPORT_BATCH);
  const fresh = `NOT EXISTS (SELECT 1 FROM queue_import_batches WHERE id = ${batch})`;
  const statements = [];
  for (const entry of entries) {
    const nick = quote(entry.username), queue = quote(entry.queueId);
    // Replace a matching native reservation with its position/work from the source.
    // The original record remains in history; unrelated participants are untouched.
    statements.push(`UPDATE queue_entries SET status = 'left', finished_at = ${timestamp}
      WHERE queue_id = ${queue} AND status = 'waiting' AND import_key IS NULL
      AND telegram_id IN (SELECT telegram_id FROM users WHERE lower(telegram_username) = ${nick}) AND ${fresh};`);
    const account = `(SELECT min(telegram_id) FROM users WHERE lower(telegram_username) = ${nick} HAVING count(*) = 1)`;
    statements.push(`INSERT INTO queue_entries
      (queue_id, telegram_id, work_type, lab_number, work_details, created_at, import_key, imported_username, imported_first_name, imported_last_name)
      SELECT ${queue}, ${account}, ${quote(entry.workType)}, ${quote(entry.labNumber)}, ${quote(entry.workDetails)}, ${timestamp},
        ${quote(entry.key)}, ${nick}, ${quote(entry.firstName)}, ${quote(entry.lastName)} WHERE ${fresh}
      ON CONFLICT(import_key) DO NOTHING;`);
  }
  statements.push(`INSERT INTO queue_import_batches (id, source_url, imported_at, entry_count)
    VALUES (${batch}, ${quote(QUEUE_IMPORT_SOURCE)}, ${timestamp}, ${entries.length}) ON CONFLICT(id) DO NOTHING;`);
  return statements.join('\n');
}

async function main() {
  if (process.argv.length !== 3) throw new Error('Usage: node scripts/prepare-queue-import.js /private/path/workbook.json');
  const entries = parseQueueWorkbook(JSON.parse(await readFile(process.argv[2], 'utf8')));
  await mkdir(new URL('../.wrangler/', import.meta.url), { recursive: true });
  const path = new URL('../.wrangler/queue-import.sql', import.meta.url);
  await writeFile(path, createQueueImportSql(entries), { mode: 0o600 });
  await chmod(path, 0o600);
  for (const [, id] of subjects) console.log(`${id}: ${entries.filter(entry => entry.queueId === id).length} active entries prepared.`);
  console.log('Private SQL: .wrangler/queue-import.sql (0600). No remote changes made.');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
