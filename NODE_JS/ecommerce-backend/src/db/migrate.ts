import { env } from '../config/env.js';
import { runMigrations } from './migrations.js';

// CLI: npm run db:migrate
// Never print the password part of the connection string.
const masked = env.DATABASE_URL.replace(/\/\/([^:/]+):([^@]+)@/, '//$1:****@');
console.log(`Applying migrations to ${masked} ...`);
await runMigrations(env.DATABASE_URL);
console.log('Migrations applied.');
