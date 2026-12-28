import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from './src/db.js';
import { createMailer } from './src/mail.js';
import { createApp } from './src/app.js';

const { PORT = 3000, DATA_DIR = './data', SMTP_URL, ADMIN_EMAILS = '', NODE_ENV } = process.env;
const baseUrl = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const from = process.env.MAIL_FROM || 'Masinasin Community Center <bookings@localhost>';

if (NODE_ENV === 'production') {
  const missing = ['BASE_URL', 'SMTP_URL', 'MAIL_FROM', 'ADMIN_EMAILS'].filter(k => !process.env[k]);
  if (missing.length) { console.error(`Cannot start: please set ${missing.join(', ')}`); process.exit(1); }
}

mkdirSync(DATA_DIR, { recursive: true });
const db = openDb(join(DATA_DIR, 'bookings.db'));
const { app, sendReminders } = createApp({ db, send: createMailer({ smtpUrl: SMTP_URL, from }), baseUrl, adminEmails: ADMIN_EMAILS.split(',') });
const server = app.listen(PORT, () => console.log(`Masinasin bookings running at ${baseUrl}`));
const remind = () => sendReminders().catch(e => console.error('Reminders:', e));
remind();
setInterval(remind, 5 * 60e3);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => {
  server.close(() => { db.close(); process.exit(0); });
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 4000).unref();
});
