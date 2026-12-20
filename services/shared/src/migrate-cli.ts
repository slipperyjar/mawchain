/** `pnpm --filter @degen/service-shared migrate`: applies pending migrations to DATABASE_URL. */
import { connect } from './db.ts';
import { migrate } from './db.ts';

const url = process.env.DATABASE_URL;
if (!url) {
  process.stderr.write('DATABASE_URL is required\n');
  process.exit(2);
}
const sql = connect(url, { max: 1, appName: 'degen-migrate' });
migrate(sql)
  .then(async (applied) => {
    process.stdout.write(applied.length ? `applied: ${applied.join(', ')}\n` : 'up to date\n');
    await sql.end();
  })
  .catch(async (e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    await sql.end();
    process.exit(1);
  });
