import test from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDatabase } from '../scripts/local-db.js';
import { parseCsv, parseGradeSheet, changedGradeFields, GradeSheetError } from '../src/sheet-grades.js';
import { runGradeSync, runAllGradeSyncs, gradeSyncStatus, GRADE_SOURCE, GRADE_SOURCES, validateRoster } from '../src/grade-sync.js';
import { createBaselineSql } from '../scripts/prepare-grade-baseline.js';
import { ALGORITHM_ROSTER } from '../src/grade-roster.js';
import { QUEUE_USERNAMES } from '../src/access.js';

const firstDay = new Date('2026-11-18T19:00:00Z');
const nextDay = new Date('2026-11-18T21:00:00Z'); // 19 November, 00:00 Moscow.
function csv({ lab = '', test = '', total = '0', name = 'Иванов Иван Иванович', other = '5', otherGroup = '5' } = {}) {
  const cell = value => '"' + String(value).replaceAll('"', '""') + '"';
  return [
    ['','ФИО','ЛР1 (sort)','Т1\nИнтро','Итого','Экзамен'],
    ['M3101','','','','',''], ['111111','Чужой Студент',otherGroup,'','',''],
    ['M3103','','','','',''], ['123456',name,lab,test,total,''], ['234567','Петров Пётр Петрович',other,'','0',''],
    ['M3104','','','','',''], ['333333','Другой Студент',otherGroup,'','','']
  ].map(row => row.map(cell).join(',')).join('\r\n');
}
const serialize = rows => rows.map(row => row.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(',')).join('\r\n');
function opCsv({ lab = '0', component = '0', live = '0', total = '0', other = '0' } = {}) {
  const header = ['', 'ФИО', ' github', '-', '+', 'D', '12', '1', '-', '+', 'D', '12', '2', '3', '4', '5', 'Live', 'Лабы', 'Экзамен', 'Итог', 'ИСУ'];
  const student = (serial, id, score) => [serial, 'Вымышленное ФИО', '', component, component, component, component, score,
    component, component, component, component, '0', '0', '0', '0', live, total, total, total, id];
  return serialize([header, student('1', '123456', lab), student('2', '234567', other)]);
}
function discreteCsv({ hw = '0', test = '0', noise = '0', other = '0', otherGroup = '0' } = {}) {
  const header = ['Group', 'ID', 'Name', 'HW 1', 'HW 2', 'HW 3', 'HW 4', 'Test 1', 'Test 2', 'Test 3', 'Test 4', 'Min 1', 'Min 2', 'Pr', 'Lec', 'All', '🎉', 'Exam', 'Total', 'Grade'];
  const student = (group, id, score) => [group, id, 'Вымышленное ФИО', score, '0', '0', '0', id === '123456' ? test : '0', '0', '0', '0', noise, noise, noise, noise, noise, noise, noise, noise, noise];
  const marker = Array(header.length).fill(''); marker[2] = 'M3103';
  return serialize([['Discrete Math :: Fall 2026'], ['', '', '', '20'], header, student('M3102', '123456', otherGroup),
    marker, student('M3103', '123456', hw), student('М3103', '234567', other), student('M3104', '333333', otherGroup)]);
}
const sourceFor = subject => GRADE_SOURCES.find(source => source.subject === subject);
const sheetFetcher = tables => async url => {
  const source = GRADE_SOURCES.find(source => String(url).includes(`/${source.spreadsheetId}/`) && String(url).endsWith(`gid=${source.gid}`));
  assert.ok(source, 'must request a configured spreadsheet and sheet');
  const text = tables[source.subject];
  return text === null ? new Response('Unavailable', { status: 403 }) : new Response(text, { headers: { 'content-type': 'text/csv' } });
};
async function fixture(t) {
  const db = openLocalDatabase(); t.after(() => db.close());
  for (const [id, username, name] of [['1','demo_user_16','Полностью Другое Имя'],['2','demo_user_02','Другое Имя']]) {
    await db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, username, name, 'Произвольный', '2000-01-01', 1, 1).run();
  }
  const env = { DB: db, GRADE_SYNC_ENABLED: 'true' };
  const bindings = [['demo_user_16','123456'],['demo_user_02','234567']];
  const options = (text, now) => ({ now, bindings, fetcher: async () => new Response(text, { headers: { 'content-type':'text/csv' } }) });
  const run = (text, now) => runGradeSync(env, options(text, now));
  const join = (id = '1', queue = 'algorithms', type = 'other') => db.prepare('INSERT INTO queue_entries (queue_id,telegram_id,work_type,lab_number,work_details,created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(queue, id, type, type === 'lab' ? 99 : null, 'Произвольная работа', 1).run();
  const waiting = () => db.prepare("SELECT * FROM queue_entries WHERE status='waiting'").all().then(r => r.results);
  return { db, env, bindings, run, join, waiting, options };
}

test('CSV: кавычки, переносы строк, BOM, дроби; только группа M3103 и столбцы лабораторных/тестов', () => {
  const data = parseGradeSheet('\uFEFF' + csv({lab:'5,50',test:'0',name:'Иванов "Иван" Иванович'}));
  assert.equal(data.students.size,2);
  assert.deepEqual(data.columns,['lab:1','test:1']);
  assert.equal(data.students.get('123456').scores['lab:1'],5.5);
  assert.equal(data.students.get('123456').scores['test:1'],0);
  assert.ok(!data.students.has('111111'));
  assert.deepEqual(changedGradeFields({'lab:1':5.5},{'lab:1':5.50}),[]);
  assert.throws(()=>parseCsv('"unfinished'),GradeSheetError);
  assert.throws(()=>parseGradeSheet('<html>Login</html>'),GradeSheetError);
  assert.throws(()=>parseGradeSheet(csv().replace('M3103','M3102')),GradeSheetError);
});

test('все 22 привязки уникальны и совпадают со списком доступа', () => {
  assert.equal(ALGORITHM_ROSTER.length,22);
  assert.deepEqual(new Set(ALGORITHM_ROSTER.map(([name])=>name)),QUEUE_USERNAMES);
  assert.equal(new Set(ALGORITHM_ROSTER.map(([,id])=>id)).size,22);
});

test('первый снимок ничего не снимает, даже если оценки уже стоят', async t => {
  const f=await fixture(t);await f.join();
  const result=await f.run(csv({lab:'6',test:'3'}),firstDay);
  assert.equal(result.baseline,true);assert.equal(result.completed,0);
  assert.equal((await f.waiting()).length,1);
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM grade_snapshots').first()).n,2);
});

test('изменение теста снимает человека с любой работы алгоритмов, но не из других очередей', async t => {
  const f=await fixture(t);await f.run(csv({lab:'6',test:'1'}),firstDay);
  await f.join('1','algorithms','other');await f.join('1','op','lab');await f.join('1','discrete','test');await f.join('2');
  const result=await f.run(csv({lab:'6',test:'2',total:'99'}),nextDay);
  assert.equal(result.completed,1);
  const rows=await f.waiting();assert.equal(rows.length,3);
  assert.ok(!rows.some(r=>r.queue_id==='algorithms'&&r.telegram_id==='1'));
  assert.ok(rows.some(r=>r.queue_id==='algorithms'&&r.telegram_id==='2'));
  const audit=await f.db.prepare('SELECT * FROM grade_completions').first();
  assert.equal(audit.student_id,'123456');assert.equal(audit.changed_fields_json,'["test:1"]');
  assert.equal(audit.source_id,GRADE_SOURCE.id);
});

test('любое новое число: уменьшение, появление нуля и отрицательного значения тоже считаются изменением', async t => {
  const f=await fixture(t);await f.run(csv({lab:'6'}),firstDay);await f.join();
  assert.equal((await f.run(csv({lab:'0'}),nextDay)).completed,1);
  assert.deepEqual(changedGradeFields({'lab:1':null},{'lab:1':0}),['lab:1']);
  assert.deepEqual(changedGradeFields({'lab:1':6},{'lab:1':5}),['lab:1']);
  assert.deepEqual(changedGradeFields({'lab:1':0},{'lab:1':-1}),['lab:1']);
  assert.deepEqual(changedGradeFields({'lab:1':5},{'lab:1':null}),[]);
});

test('формат чисел, пустые ячейки, текст, итоговые суммы и чужие группы не снимают записи', async t => {
  const f=await fixture(t);await f.run(csv({lab:'5.50',test:'1'}),firstDay);await f.join();
  const result=await f.run(csv({lab:'5,5',test:'не сдал',total:'100',otherGroup:'100'}),nextDay);
  assert.equal(result.completed,0);assert.equal((await f.waiting()).length,1);
});

test('повторный и одновременный запуск за московский день не применяют сверку дважды', async t => {
  const f=await fixture(t);await f.run(csv({test:'1'}),firstDay);await f.join();
  const results=await Promise.all([f.run(csv({test:'2'}),nextDay),f.run(csv({test:'2'}),nextDay)]);
  assert.equal(results.filter(r=>r.skipped).length,1);
  assert.equal(results.find(r=>!r.skipped).completed,1);
  await f.join();
  assert.equal((await f.run(csv({test:'3'}),new Date(nextDay.getTime()+60000))).skipped,true);
  assert.equal((await f.waiting()).length,1);
});

test('ошибка загрузки или отсутствующая привязка не меняет очередь и предыдущий снимок', async t => {
  const f=await fixture(t);await f.run(csv({lab:'1'}),firstDay);await f.join();
  const before=await f.db.prepare('SELECT scores_json FROM grade_snapshots WHERE student_id=?').bind('123456').first();
  await assert.rejects(runGradeSync(f.env,{now:nextDay,bindings:f.bindings,fetcher:async()=>new Response('Login',{status:403})}),GradeSheetError);
  await assert.rejects(f.run(csv({lab:'2'}).replace('123456','999999'),nextDay),GradeSheetError);
  assert.equal((await f.waiting()).length,1);
  assert.deepEqual(await f.db.prepare('SELECT scores_json FROM grade_snapshots WHERE student_id=?').bind('123456').first(),before);
  const status=await gradeSyncStatus(f.env), algorithms=status.sources.find(source=>source.subject==='algorithms');
  assert.ok(algorithms.error);assert.equal(algorithms.lastSuccessAt,firstDay.getTime());
  assert.ok(!JSON.stringify(status).includes('123456'));
  assert.equal((await f.run(csv({lab:'2'}),nextDay)).completed,1);
});

test('ошибка транзакции откатывает снятие, аудит и новый снимок вместе', async t => {
  const f=await fixture(t);await f.run(csv({lab:'1'}),firstDay);await f.join();
  const original=f.db.batch.bind(f.db);
  t.mock.method(f.db,'batch',statements=>original([...statements,f.db.prepare("INSERT INTO grade_sync_state (source_id) VALUES ('algorithms-m3103')")]));
  await assert.rejects(f.run(csv({lab:'2'}),nextDay),GradeSheetError);
  assert.equal((await f.waiting()).length,1);
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM grade_completions').first()).n,0);
  const snapshot=await f.db.prepare('SELECT scores_json FROM grade_snapshots WHERE student_id=?').bind('123456').first();
  assert.equal(JSON.parse(snapshot.scores_json)['lab:1'],1);
});

test('исчезнувший столбец не превращает восстановление ведомости в массовую сдачу', async t => {
  const f=await fixture(t);
  const before=csv({lab:'1'}).split('\r\n').map((line,i)=>line+','+(i===0?'ЛР2':i===4?'2':'')).join('\r\n');
  await f.run(before,firstDay);await f.join();
  await assert.rejects(f.run(csv({lab:'2'}),nextDay),GradeSheetError);
  assert.equal((await f.waiting()).length,1);
  assert.equal((await f.db.prepare('SELECT last_success_at FROM grade_sync_state').first()).last_success_at,firstDay.getTime()/1000);
});

test('ОП: только итоговые лабораторные 1–5; ID берётся из ИСУ, а не номера строки', () => {
  const sheet = parseGradeSheet(opCsv({lab:'11,04',component:'99',live:'88',total:'77'}),'M3103','op');
  assert.deepEqual(sheet.columns,['lab:1','lab:2','lab:3','lab:4','lab:5']);
  assert.equal(sheet.students.size,2);
  assert.deepEqual(sheet.students.get('123456').scores,{'lab:1':11.04,'lab:2':0,'lab:3':0,'lab:4':0,'lab:5':0});
  assert.equal(sheet.students.has('1'),false);
});

test('дискретная математика: только HW 1–4 у M3103, без Test/Min/Pr/Lec/сумм/экзамена', () => {
  const sheet = parseGradeSheet(discreteCsv({hw:'3,5',test:'-1',noise:'90',otherGroup:'100'}),'M3103','discrete');
  assert.equal(sheet.students.size,2);
  assert.equal(sheet.students.has('333333'),false);
  assert.deepEqual(sheet.columns,['homework:1','homework:2','homework:3','homework:4']);
  assert.deepEqual(sheet.students.get('123456').scores,{'homework:1':3.5,'homework:2':0,'homework:3':0,'homework:4':0});
});

test('Test дискретной математики не обязательны: удаление и дубли этих столбцов не мешают HW', () => {
  const rows=parseCsv(discreteCsv({hw:'3.5',test:'9'}));
  const header=rows.find(row=>row.includes('Group'));
  const ignored=new Set(header.flatMap((title,index)=>/^Test [1-4]$/.test(title)?[index]:[]));
  const expected=parseGradeSheet(serialize(rows),'M3103','discrete');
  const withoutTests=rows.map(row=>row.filter((_,index)=>!ignored.has(index)));
  assert.deepEqual(parseGradeSheet(serialize(withoutTests),'M3103','discrete'),expected);
  header[header.indexOf('Test 2')]='Test 1';
  assert.deepEqual(parseGradeSheet(serialize(rows),'M3103','discrete'),expected);
});

test('новые форматы отклоняют пропавшие/повторные столбцы, ID и обрезанные строки', () => {
  for (const [subject,text,required] of [['op',opCsv(),'5'],['discrete',discreteCsv(),'HW 4']]) {
    const rows = parseCsv(text), index = rows.findIndex(row=>row.includes(required));
    const missing = structuredClone(rows); missing[index][missing[index].indexOf(required)]='Удалён';
    assert.throws(()=>parseGradeSheet(serialize(missing),'M3103',subject),GradeSheetError);
    const duplicate = structuredClone(rows); duplicate[index].push(required);
    assert.throws(()=>parseGradeSheet(serialize(duplicate),'M3103',subject),GradeSheetError);
    assert.throws(()=>parseGradeSheet(text.replaceAll('234567','123456'),'M3103',subject),GradeSheetError);
    const truncated = structuredClone(rows); truncated.at(-2).pop();
    assert.throws(()=>parseGradeSheet(serialize(truncated),'M3103',subject),GradeSheetError);
  }
});

test('ночная проверка трёх предметов: первый снимок независим, изменения снимают только нужную очередь', async t => {
  const f=await fixture(t);
  const run = (tables,now)=>runAllGradeSyncs(f.env,{now,bindings:f.bindings,fetcher:sheetFetcher(tables)});
  for (const subject of ['op','discrete','algorithms']) { await f.join('1',subject);await f.join('2',subject); }
  const baseline=await run({op:opCsv(),discrete:discreteCsv(),algorithms:csv({lab:'1'})},firstDay);
  assert.equal(baseline.sources.length,3);
  assert.ok(baseline.sources.every(source=>source.baseline&&source.completed===0));
  assert.equal((await f.waiting()).length,6);
  const update=await run({op:opCsv({lab:'1'}),discrete:discreteCsv({hw:'0',noise:'100'}),algorithms:csv({lab:'1'})},nextDay);
  assert.deepEqual(update.sources.map(source=>[source.subject,source.completed]),[['op',1],['discrete',0],['algorithms',0]]);
  assert.deepEqual((await f.waiting()).map(row=>[row.queue_id,row.telegram_id]).sort(),[['algorithms','1'],['algorithms','2'],['discrete','1'],['discrete','2'],['op','2']]);
  const later=new Date(nextDay.getTime()+86400000);
  const next=await run({op:opCsv({lab:'1'}),discrete:discreteCsv({hw:'1',test:'99'}),algorithms:csv({lab:'1'})},later);
  assert.equal(next.sources.find(source=>source.subject==='discrete').completed,1);
  const audit=await f.db.prepare('SELECT source_id, changed_fields_json FROM grade_completions ORDER BY entry_id').all();
  assert.deepEqual(audit.results.map(row=>[row.source_id,row.changed_fields_json]),[['op-m3103','["lab:1"]'],['discrete-m3103','["homework:1"]']]);
});

async function addLegacyScores(f, source, fields) {
  const rows=await f.db.prepare('SELECT student_id,scores_json FROM grade_snapshots WHERE source_id=?').bind(source.id).all();
  await f.db.batch(rows.results.map(row=>f.db.prepare('UPDATE grade_snapshots SET scores_json=? WHERE source_id=? AND student_id=?')
    .bind(JSON.stringify({...JSON.parse(row.scores_json),...fields}),source.id,row.student_id)));
}

test('старые снимки дискретной математики сохраняют HW; изменения Test не снимают участников', async t => {
  const f=await fixture(t), source=sourceFor('discrete');
  const run=(text,now)=>runGradeSync(f.env,{...f.options(text,now),source});
  await run(discreteCsv({hw:'5'}),firstDay);
  await addLegacyScores(f,source,{'test:1':1,'test:2':2,'test:3':3,'test:4':4});
  await f.join('1','discrete','test');await f.join('1','op');await f.join('1','algorithms');
  const result=await run(discreteCsv({hw:'5',test:'99',noise:'100'}),nextDay);
  assert.equal(result.baseline,false);assert.equal(result.changedStudents,0);assert.equal(result.completed,0);
  assert.equal((await f.waiting()).length,3);
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM grade_completions').first()).n,0);
  const rows=await f.db.prepare('SELECT scores_json FROM grade_snapshots WHERE source_id=?').bind(source.id).all();
  assert.ok(rows.results.every(row=>Object.keys(JSON.parse(row.scores_json)).every(key=>key.startsWith('homework:'))));
  const later=new Date(nextDay.getTime()+86400000);
  assert.equal((await run(discreteCsv({hw:'0',test:'-1'}),later)).completed,1);
  assert.deepEqual((await f.waiting()).map(row=>row.queue_id).sort(),['algorithms','op']);
  const audit=await f.db.prepare('SELECT changed_fields_json FROM grade_completions').first();
  assert.equal(audit.changed_fields_json,'["homework:1"]');
});

test('изменение любого HW при переходе со старого снимка снимает запись, включая ноль и уменьшение', async t => {
  const source=sourceFor('discrete');
  for (let index=1;index<=4;index++) {
    const f=await fixture(t);
    const run=(text,now)=>runGradeSync(f.env,{...f.options(text,now),source});
    const before=parseCsv(discreteCsv()), after=structuredClone(before);
    const header=before.find(row=>row.includes('Group')), column=header.indexOf(`HW ${index}`);
    const student=rows=>rows.find(row=>row[0]==='M3103'&&row[1]==='123456');
    student(before)[column]=index===2?'':'5';
    student(after)[column]=index===2?'-1':'0';
    await run(serialize(before),firstDay);
    await addLegacyScores(f,source,{'test:1':0,'test:2':0,'test:3':0,'test:4':0});
    await f.join('1','discrete','test');
    const result=await run(serialize(after),nextDay);
    assert.equal(result.baseline,false);assert.equal(result.completed,1,`HW ${index}`);
    const audit=await f.db.prepare('SELECT changed_fields_json FROM grade_completions').first();
    assert.equal(audit.changed_fields_json,JSON.stringify([`homework:${index}`]));
  }
});

test('разрешено исключить только Test 1–4 дискретной математики, остальные пропавшие поля блокируют сверку', async t => {
  for (const [subject,text,field] of [['discrete',discreteCsv(),'homework:5'],['discrete',discreteCsv(),'test:5'],['op',opCsv(),'test:1'],['algorithms',csv(),'test:2']]) {
    const f=await fixture(t), source=sourceFor(subject);
    const run=(now)=>runGradeSync(f.env,{...f.options(text,now),source});
    await run(firstDay);await addLegacyScores(f,source,{[field]:1});await f.join('1',subject);
    const before=await f.db.prepare('SELECT * FROM grade_snapshots WHERE source_id=? ORDER BY student_id').bind(source.id).all();
    await assert.rejects(run(nextDay),GradeSheetError);
    assert.equal((await f.waiting()).length,1);
    assert.deepEqual(await f.db.prepare('SELECT * FROM grade_snapshots WHERE source_id=? ORDER BY student_id').bind(source.id).all(),before);
  }
});

test('недоступная ведомость сохраняет свой снимок и очередь, остальные предметы проверяются', async t => {
  const f=await fixture(t);
  const run=(tables,now)=>runAllGradeSyncs(f.env,{now,bindings:f.bindings,fetcher:sheetFetcher(tables)});
  const initial={op:opCsv(),discrete:discreteCsv(),algorithms:csv({lab:'1'})};
  await run(initial,firstDay);
  for (const subject of ['op','discrete','algorithms']) await f.join('1',subject);
  await assert.rejects(run({op:null,discrete:discreteCsv({hw:'2'}),algorithms:csv({lab:'2'})},nextDay),GradeSheetError);
  assert.deepEqual((await f.waiting()).map(row=>row.queue_id),['op']);
  const state=await gradeSyncStatus(f.env);
  assert.ok(state.sources.find(source=>source.subject==='op').error);
  assert.equal(state.sources.find(source=>source.subject==='op').lastSuccessAt,firstDay.getTime());
  assert.ok(state.sources.filter(source=>source.subject!=='op').every(source=>!source.error&&source.lastSuccessAt===nextDay.getTime()));
  const retry=await run({op:opCsv({lab:'3'}),discrete:discreteCsv({hw:'99'}),algorithms:csv({lab:'99'})},nextDay);
  assert.equal(retry.sources.find(source=>source.subject==='op').completed,1);
  assert.ok(retry.sources.filter(source=>source.subject!=='op').every(source=>source.skipped));
});

test('компоненты и Live ОП, Test/Min/Pr/Lec дискретной математики не снимают участников', async t => {
  const f=await fixture(t);
  for (const [subject,before,after] of [
    ['op',opCsv({lab:'5.50'}),opCsv({lab:'5,5',component:'99',live:'99',total:'100'})],
    ['discrete',discreteCsv(),discreteCsv({test:'99',noise:'99',otherGroup:'99'})]
  ]) {
    const source=sourceFor(subject);
    await runGradeSync(f.env,{...f.options(before,firstDay),source});await f.join('1',subject);
    const result=await runGradeSync(f.env,{...f.options(after,nextDay),source});
    assert.equal(result.completed,0);assert.equal(result.changedStudents,0);
  }
  assert.equal((await f.waiting()).length,2);
});

test('исчезновение студента новой ведомости не меняет её исходный снимок', async t => {
  const f=await fixture(t);
  for (const [subject,text] of [['op',opCsv()],['discrete',discreteCsv()]]) {
    const source=sourceFor(subject);
    await runGradeSync(f.env,{...f.options(text,firstDay),source});await f.join('1',subject);
    await assert.rejects(runGradeSync(f.env,{...f.options(text.replaceAll('234567','999999'),nextDay),source}),GradeSheetError);
    const state=await f.db.prepare('SELECT last_success_at FROM grade_sync_state WHERE source_id=?').bind(source.id).first();
    assert.equal(state.last_success_at,firstDay.getTime()/1000);
  }
  assert.equal((await f.waiting()).length,2);
});

test('новые исходные снимки не завершают записи, сохраняют снимок алгоритмов и не перезаписываются', async t => {
  const f=await fixture(t);await f.run(csv({lab:'5'}),firstDay);
  for (const subject of ['op','discrete','algorithms']) await f.join('1',subject);
  const snapshots=[['op',opCsv({lab:'10'})],['discrete',discreteCsv({test:'5'})],['algorithms',csv({lab:'99'})]]
    .map(([subject,text])=>({source:sourceFor(subject),sheet:parseGradeSheet(text,'M3103',subject)}));
  const apply=sql=>f.db.batch(sql.split(';').filter(statement=>statement.trim()).map(statement=>f.db.prepare(statement)));
  await apply(createBaselineSql(snapshots,nextDay));
  const before=await f.db.prepare('SELECT * FROM grade_snapshots ORDER BY source_id,student_id').all();
  await apply(createBaselineSql(snapshots.map(({source,sheet})=>({source,sheet:{...sheet,students:new Map([...sheet.students].map(([id,row])=>[id,{...row,scores:{'lab:1':100}}]))}})),new Date(nextDay.getTime()+86400000)));
  assert.deepEqual(await f.db.prepare('SELECT * FROM grade_snapshots ORDER BY source_id,student_id').all(),before);
  assert.equal((await f.waiting()).length,3);
  const old=await f.db.prepare('SELECT scores_json FROM grade_snapshots WHERE source_id=? AND student_id=?').bind(GRADE_SOURCE.id,'123456').first();
  assert.equal(JSON.parse(old.scores_json)['lab:1'],5);
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM grade_completions').first()).n,0);
});

test('статус всех ведомостей не раскрывает оценки, ID, профили или внутренние блокировки', async t => {
  const f=await fixture(t);
  const empty=await gradeSyncStatus(f.env);
  assert.equal(empty.sources.length,3);assert.ok(empty.sources.every(source=>source.lastSuccessAt===null));
  await f.run(csv({lab:'7.345'}),firstDay);
  const status=await gradeSyncStatus(f.env), text=JSON.stringify(status);
  assert.equal(status.time,'00:00');assert.equal(status.timezone,'Europe/Moscow');
  assert.ok(['123456','234567','scores','lock_owner','lock_until','7.345','Вымышленное','Произвольный'].every(value=>!text.includes(value)));
  assert.deepEqual(await gradeSyncStatus({GRADE_SYNC_ENABLED:'false'}),{enabled:false});
});

test('импортированные участники без аккаунта снимаются по ведомостям каждого предмета с сохранением аудита', async t => {
  const f = await fixture(t);
  await f.db.prepare("DELETE FROM users WHERE telegram_id='1'").run();
  for (const [subject, before, after] of [
    ['op', opCsv({lab:'1'}), opCsv({lab:'2'})],
    ['discrete', discreteCsv({hw:'1'}), discreteCsv({hw:'2'})],
    ['algorithms', csv({lab:'1'}), csv({lab:'2'})]
  ]) {
    const source = sourceFor(subject);
    await runGradeSync(f.env, { ...f.options(before, firstDay), source });
    await f.db.prepare(`INSERT INTO queue_entries
      (queue_id,work_type,work_details,created_at,import_key,imported_username,imported_first_name,imported_last_name)
      VALUES (?,'other','Не указана',1,?,'demo_user_16','Иван','Иванов')`).bind(subject, 'import:' + subject).run();
    const result = await runGradeSync(f.env, { ...f.options(after, nextDay), source });
    assert.equal(result.completed, 1);
    const audit = await f.db.prepare('SELECT * FROM grade_completions WHERE source_id=?').bind(source.id).first();
    assert.equal(audit.student_id, '123456');
  }
  assert.equal((await f.waiting()).length, 0);
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM grade_completions').first()).n, 3);
});
