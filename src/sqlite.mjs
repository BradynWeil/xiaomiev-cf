import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

class Statement {
  constructor(sql, values = []) {
    this.sql = sql;
    this.values = values;
  }

  bind(...values) {
    return new Statement(this.sql, values);
  }

  first() {
    return this.sql.get(...this.values) ?? null;
  }

  all() {
    return { results: this.sql.all(...this.values) };
  }

  run() {
    return this.sql.run(...this.values);
  }
}

export function openDatabase(path) {
  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec(readFileSync(new URL('../schema/001_init.sql', import.meta.url), 'utf8'));
  } catch (error) {
    db.close();
    throw error;
  }

  return {
    prepare(sql) {
      return new Statement(db.prepare(sql));
    },
    batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(statement => statement.run());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close() {
      db.close();
    },
  };
}
