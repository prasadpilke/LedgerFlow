/**
 * LedgerFlow to try things in: `npm run dev:test`, then open the website as usual.
 * It has its own database in backend/.testshop, so it never touches the one in .env,
 * and what you enter is still there after a restart. Delete that folder to start empty.
 * For a Super Admin login, put SUPER_ADMIN_PASSWORD='...' in backend/.testshop/.env (never in git).
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { ensureSuperAdminSeeded } from '../database/seedSuperAdmin.js';
import { NoopNotificationProvider } from '../providers/notification/noopNotificationProvider.js';
import { LocalStorageProvider } from '../providers/storage/localStorageProvider.js';
import { InMemoryAuthProvider, PgliteDatabaseProvider } from './testHelpers.js';

const folder = path.resolve(process.cwd(), '.testshop');
fs.mkdirSync(folder, { recursive: true });
dotenv.config({ path: path.join(folder, '.env') });

const dbProvider = new PgliteDatabaseProvider(path.join(folder, 'db'));
await dbProvider.migrateAndSeed();
await ensureSuperAdminSeeded(dbProvider);

const app = createApp({
  dbProvider,
  authProvider: new InMemoryAuthProvider(),
  storageProvider: new LocalStorageProvider(path.join(folder, 'files')),
  notificationProvider: new NoopNotificationProvider(),
});

const server = app.listen(env.PORT, '127.0.0.1', () => {
  console.log(`Test shop ready on http://localhost:${env.PORT}. The live database is not used.`);
});

const stop = () => {
  server.close();
  void dbProvider.close().finally(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
