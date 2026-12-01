// Generates an ignored, private SQL snapshot. Never completes any queue entry.
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { fetchGradeSheet, validateRoster, GRADE_SOURCES } from '../src/grade-sync.js';
import { moscowDate } from '../src/dates.js';

const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
export function createBaselineSql(snapshots, now = new Date()) {
  const timestamp = Math.floor(now.getTime() / 1000), statements = [];
  for (const { source: config, sheet } of snapshots) {
    const source = quote(config.id);
    const canInitialize = `EXISTS (SELECT 1 FROM grade_sync_state WHERE source_id = ${source} AND last_success_at = 0 AND lock_until <= ${timestamp})`;
    statements.push(`INSERT OR IGNORE INTO grade_sync_state (source_id) VALUES (${source});`);
    for (const [id, student] of sheet.students) {
      statements.push(`INSERT INTO grade_snapshots (source_id, student_id, scores_json, captured_at)
        SELECT ${source}, ${quote(id)}, ${quote(JSON.stringify(student.scores))}, ${timestamp} WHERE ${canInitialize}
        ON CONFLICT(source_id, student_id) DO UPDATE SET scores_json = excluded.scores_json, captured_at = excluded.captured_at
        WHERE ${canInitialize};`);
    }
    statements.push(`UPDATE grade_sync_state SET last_attempt_at = ${timestamp}, last_success_at = ${timestamp},
      last_run_day = ${quote(moscowDate(now))}, last_error = '', snapshot_count = ${sheet.students.size}
      WHERE source_id = ${source} AND ${canInitialize};`);
  }
  return statements.join('\n');
}
async function main() {
  const requested = process.argv.slice(2);
  const sources = requested.length ? requested.map(name => GRADE_SOURCES.find(source => source.subject === name || source.id === name)) : GRADE_SOURCES;
  if (sources.some(source => !source) || new Set(sources).size !== sources.length) {
    throw new Error('Use unique source names: op, discrete, algorithms.');
  }
  const results = await Promise.allSettled(sources.map(async source => {
    const sheet = await fetchGradeSheet(fetch, source);
    validateRoster(sheet);
    return { source, sheet };
  }));
  if (results.some(result => result.status === 'rejected')) throw new Error('Could not read all requested sheets.');
  const snapshots = results.map(result => result.value);
  await mkdir(new URL('../.wrangler/', import.meta.url), { recursive: true });
  const path = new URL('../.wrangler/grade-baseline.sql', import.meta.url);
  await writeFile(path, createBaselineSql(snapshots), { mode: 0o600 });
  await chmod(path, 0o600);
  for (const { source, sheet } of snapshots) console.log(`Prepared ${source.subject}: ${sheet.students.size} students, ${sheet.columns.length} tracked columns.`);
  console.log('Private file: .wrangler/grade-baseline.sql (0600).');
  console.log('No queue entries are changed. Apply once before the first scheduled comparison; an existing successful snapshot will not be overwritten.');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => { console.error('Could not prepare initial snapshot. Check source names, sheet access, layout and roster bindings.'); process.exitCode = 1; });
}
