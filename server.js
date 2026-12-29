import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from './src/db.js';
import { createMailer } from './src/mail.js';
import { createApp } from './src/app.js';
import { readConfig } from './src/config.js';

const { PORT = 3000, DATA_DIR = './data', ADMIN_EMAILS = '', NODE_ENV } = process.env;
const { baseUrl, smtp, from, contact, missing } = readConfig(process.env, PORT);

if (NODE_ENV === 'production' && missing.length) {
  // Say what's missing instead of crashing, so a first launch can be finished from the host's website.
  console.error(`Not ready: please set ${missing.join(', ')}`);
  const page = `<!doctype html><meta name="viewport" content="width=device-width"><title>Almost ready</title><h1>Almost ready</h1><p>These settings still need to be added: ${missing.join(', ')}</p>`;
  createServer((req, res) => {
    res.writeHead(req.url === '/healthz' ? 200 : 503, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page);
  }).listen(PORT);
} else start();

function start() {
  mkdirSync(DATA_DIR, { recursive: true });
  const db = openDb(join(DATA_DIR, 'bookings.db'));
  const { app, sendReminders } = createApp({ db, send: createMailer({ smtp, from, contact }), baseUrl, adminEmails: ADMIN_EMAILS.split(',') });
  const server = app.listen(PORT, () => console.log(`Masinasin bookings running at ${baseUrl}`));
  const remind = () => sendReminders().catch(e => console.error('Reminders:', e));
  remind();
  setInterval(remind, 5 * 60e3);
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => {
    server.close(() => { db.close(); process.exit(0); });
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 4000).unref();
  });
}
