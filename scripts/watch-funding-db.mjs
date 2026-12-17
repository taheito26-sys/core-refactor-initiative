import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync, unlinkSync } from 'node:fs';

export async function createTestDatabase() {
  if (!process.argv.includes('--race')) {
    const { PGlite } = await import('@electric-sql/pglite');
    return { db: new PGlite() };
  }
  // Never connect to the application database or inherit its credentials.
  const { default: pg } = await import('pg');
  const dir = mkdtempSync(join(tmpdir(), 'watch-race-'));
  const data = join(dir, 'data');
  const pass = join(dir, 'pw');
  const config = {
    host: '127.0.0.1',
    port: 59472,
    database: 'postgres',
    user: 'postgres',
    password: randomUUID(),
    ssl: false,
  };
  const run = (name, args) => execFileSync(name, args, { windowsHide: true, stdio: 'ignore' });
  writeFileSync(pass, config.password, { mode: 0o600 });
  try {
    run('initdb', [
      '-D',
      data,
      '--no-locale',
      '--encoding=UTF8',
      '-U',
      config.user,
      '-A',
      'scram-sha-256',
      '--pwfile=' + pass,
    ]);
  } finally {
    unlinkSync(pass);
  }
  const stop = () => run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
  run('pg_ctl', [
    '-D',
    data,
    '-l',
    join(dir, 'test.log'),
    '-o',
    '-h 127.0.0.1 -p ' + config.port,
    '-w',
    'start',
  ]);
  pg.types.setTypeParser(20, Number);
  const db = new pg.Client(config);
  try {
    await db.connect();
  } catch (error) {
    stop();
    throw error;
  }
  db.exec = (sql) => db.query(sql);
  db.close = async () => {
    try {
      await db.end();
    } finally {
      stop();
    }
  };
  return { db, pg, config };
}
