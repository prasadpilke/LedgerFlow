/** Command: creates the demo business. */

import { env } from '../config/env.js';
import { PostgresDatabaseProvider } from '../providers/database/postgresDatabaseProvider.js';
import { seedDemoData } from './demoManager.js';

async function main(): Promise<void> {
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be configured to run demo seed');
  }
  const dbProvider = new PostgresDatabaseProvider(env.DATABASE_URL);
  try {
    const result = await seedDemoData(dbProvider);
    console.log(JSON.stringify({ success: true, ...result }, null, 2));
  } finally {
    await dbProvider.close();
  }
}

main().catch((err) => {
  console.error('Demo seed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
