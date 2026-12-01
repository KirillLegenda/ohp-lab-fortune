// SQLite adapter for the built-in local server and integration tests, never used by the Worker.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

export function openLocalDatabase(path = ':memory:') {
  const sqlite = new DatabaseSync(path);
  const directory = new URL('../migrations/', import.meta.url);
  sqlite.exec('CREATE TABLE IF NOT EXISTS local_schema_migrations (name TEXT PRIMARY KEY)');
  for (const name of readdirSync(directory).filter(name => name.endsWith('.sql')).sort()) {
    if (sqlite.prepare('SELECT name FROM local_schema_migrations WHERE name = ?').get(name)) continue;
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      sqlite.exec(readFileSync(new URL(name, directory), 'utf8'));
      sqlite.prepare('INSERT INTO local_schema_migrations (name) VALUES (?)').run(name);
      sqlite.exec('COMMIT');
    } catch (error) { sqlite.exec('ROLLBACK'); sqlite.close(); throw error; }
  }
  sqlite.exec('PRAGMA foreign_keys = ON');
  let queue = Promise.resolve();
  const prepare = sql => {
    const statement = sqlite.prepare(sql);
    const bound = values => ({
      bind: (...next) => bound(next),
      async first(column) {
        const row = statement.get(...values);
        return row ? (column ? row[column] : row) : null;
      },
      async all() { return { results: statement.all(...values), success: true }; },
      async run() { return { success: true, meta: { changes: Number(statement.run(...values).changes) } }; }
    });
    return bound([]);
  };
  return {
    prepare,
    batch(statements) {
      const result = queue.then(async () => {
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          const results = [];
          for (const statement of statements) results.push(await statement.run());
          sqlite.exec('COMMIT');
          return results;
        } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
      });
      queue = result.catch(() => {});
      return result;
    },
    close: () => sqlite.close()
  };
}
