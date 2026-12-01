export class GradeSheetError extends Error {}
export const normalizeStudentName = name => name.normalize('NFKC').trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/gu, ' ');

export function parseCsv(input) {
  const text = input.replace(/^\uFEFF/, '');
  if (text.length > 2_000_000) throw new GradeSheetError('Таблица слишком большая.');
  const rows = []; let row = [], cell = '', quoted = false, closed = false;
  const pushCell = () => { row.push(cell); cell = ''; closed = false; if (row.length > 128) throw new GradeSheetError('Изменилась структура таблицы.'); };
  const pushRow = () => { pushCell(); rows.push(row); row = []; if (rows.length > 5000) throw new GradeSheetError('Таблица слишком большая.'); };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else { quoted = false; closed = true; } }
      else cell += c;
    } else if (c === '"') {
      if (cell || closed) throw new GradeSheetError('Некорректный CSV.');
      quoted = true;
    } else if (c === ',') pushCell();
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; pushRow(); }
    else { if (closed) throw new GradeSheetError('Некорректный CSV.'); cell += c; }
  }
  if (quoted) throw new GradeSheetError('CSV загружен не полностью.');
  if (cell || row.length || closed) pushRow();
  return rows;
}
export function numericGrade(value) {
  const text = String(value ?? '').trim().replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}
const groupName = value => String(value ?? '').normalize('NFKC').trim().toUpperCase().replace(/^М/, 'M');
function exactColumn(header, title) {
  const indices = header.flatMap((cell, index) => cell.trim() === title ? [index] : []);
  if (indices.length !== 1) throw new GradeSheetError('Обязательные столбцы ведомости отсутствуют или дублируются.');
  return indices[0];
}
function addStudent(students, row, header, idColumn, nameColumn, columns) {
  const id = row[idColumn]?.trim(), fullName = row[nameColumn]?.trim();
  if (!/^\d{5,8}$/.test(id) || !fullName || students.has(id) || row.length !== header.length) {
    throw new GradeSheetError('Изменилась структура строк группы.');
  }
  const scores = Object.fromEntries(columns.map(column => [column.key, numericGrade(row[column.index])]));
  students.set(id, { id, fullName, scores });
}
function parseOpSheet(rows) {
  const headerIndex = rows.findIndex(row => row.some(cell => cell.trim() === 'ФИО') && row.some(cell => cell.trim() === 'ИСУ'));
  if (headerIndex < 0) throw new GradeSheetError('В ведомости ОП не найдены ФИО и ИСУ.');
  const header = rows[headerIndex], nameColumn = exactColumn(header, 'ФИО'), idColumn = exactColumn(header, 'ИСУ');
  // Only final lab scores. Component marks, Live, subtotals and the exam are excluded.
  const columns = Array.from({ length: 5 }, (_, i) => ({ index: exactColumn(header, String(i + 1)), key: `lab:${i + 1}` }));
  const students = new Map();
  for (const row of rows.slice(headerIndex + 1)) {
    if (row.every(cell => !cell.trim())) continue;
    addStudent(students, row, header, idColumn, nameColumn, columns);
  }
  if (!students.size) throw new GradeSheetError('Ведомость ОП пуста.');
  return { students, columns: columns.map(column => column.key) };
}
function parseDiscreteSheet(rows, group) {
  const headerIndex = rows.findIndex(row => ['Group', 'ID', 'Name'].every(title => row.some(cell => cell.trim() === title)));
  if (headerIndex < 0) throw new GradeSheetError('В ведомости дискретной математики не найдены Group, ID и Name.');
  const header = rows[headerIndex], groupColumn = exactColumn(header, 'Group');
  const idColumn = exactColumn(header, 'ID'), nameColumn = exactColumn(header, 'Name');
  // Only homework can complete a discrete-math queue entry; Test scores are ignored.
  const columns = Array.from({ length: 4 }, (_, i) => ({ index: exactColumn(header, `HW ${i + 1}`), key: `homework:${i + 1}` }));
  const students = new Map();
  for (const row of rows.slice(headerIndex + 1)) {
    if (groupName(row[groupColumn]) !== groupName(group)) continue;
    addStudent(students, row, header, idColumn, nameColumn, columns);
  }
  if (!students.size) throw new GradeSheetError('Группа M3103 не найдена в ведомости дискретной математики.');
  return { students, columns: columns.map(column => column.key) };
}
export function parseGradeSheet(csv, group = 'M3103', subject = 'algorithms') {
  const rows = parseCsv(csv);
  if (subject === 'op') return parseOpSheet(rows);
  if (subject === 'discrete') return parseDiscreteSheet(rows, group);
  if (subject !== 'algorithms') throw new GradeSheetError('Неизвестный формат ведомости.');
  const header = rows.find(row => row.some(cell => cell.trim().toUpperCase() === 'ФИО'));
  if (!header) throw new GradeSheetError('В таблице не найден столбец ФИО.');
  const nameColumn = header.findIndex(cell => cell.trim().toUpperCase() === 'ФИО');
  const columns = [];
  for (const [index, title] of header.entries()) {
    const match = title.trim().match(/^(ЛР|[ТT])\s*(\d+)(?:\s|\(|$)/iu);
    if (!match) continue;
    const number = Number(match[2]);
    const key = `${match[1].toUpperCase() === 'ЛР' ? 'lab' : 'test'}:${number}`;
    if (columns.some(column => column.key === key)) throw new GradeSheetError('Номера лабораторных или тестов дублируются.');
    columns.push({ index, key });
  }
  if (!columns.some(column => column.key.startsWith('lab:')) || !columns.some(column => column.key.startsWith('test:'))) {
    throw new GradeSheetError('В таблице не найдены лабораторные и тесты.');
  }
  const target = groupName(group);
  let active = false, found = 0; const students = new Map();
  for (const row of rows) {
    const marker = groupName(row[0]);
    if (/^M\d{4}$/.test(marker)) { active = marker === target; if (active) found++; continue; }
    if (!active || !row[nameColumn]?.trim()) continue;
    addStudent(students, row, header, 0, nameColumn, columns);
  }
  if (found !== 1 || !students.size) throw new GradeSheetError('Группа M3103 не найдена или указана неоднозначно.');
  return { students, columns: columns.map(column => column.key) };
}
export function changedGradeFields(previous, current) {
  if (!previous) return []; // First observation is a baseline, never a completion.
  return Object.keys(current).filter(key => typeof current[key] === 'number' && current[key] !== previous[key]);
}
