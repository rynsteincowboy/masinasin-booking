import test from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../src/config.js';

test('Gmail on Fly.io needs only three settings', () => {
  const c = readConfig({ FLY_APP_NAME: 'masinasin', ADMIN_EMAILS: 'a@b.ca', SMTP_USER: 'hall@gmail.com', SMTP_PASSWORD: 'abcd efgh ijkl mnop' }, 1);
  assert.deepEqual(c.missing, []);
  assert.equal(c.baseUrl, 'https://masinasin.fly.dev');
  assert.equal(c.from, 'Masinasin Community Center <hall@gmail.com>');
  assert.deepEqual(c.smtp, { host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: 'hall@gmail.com', pass: 'abcdefghijklmnop' } });
});

test('missing settings are named, and nothing is needed to try it locally', () => {
  assert.deepEqual(readConfig({ FLY_APP_NAME: 'x' }, 1).missing, ['ADMIN_EMAILS', 'SMTP_USER', 'SMTP_PASSWORD']);
  assert.deepEqual(readConfig({ SMTP_USER: 'resend', SMTP_PASSWORD: 'k', ADMIN_EMAILS: 'a@b.ca', SMTP_HOST: 'smtp.example.com', BASE_URL: 'https://x.ca/' }, 1).missing, ['MAIL_FROM']);
  assert.equal(readConfig({}, 3000).baseUrl, 'http://localhost:3000');
});

test('Yahoo addresses use Yahoo\'s server', () => {
  for (const user of ['hall@yahoo.ca', 'hall@yahoo.com', 'hall@ymail.com']) {
    const c = readConfig({ FLY_APP_NAME: 'x', ADMIN_EMAILS: 'a@b.ca', SMTP_USER: user, SMTP_PASSWORD: 'abcd efgh ijkl mnop' }, 1);
    assert.deepEqual([c.missing, c.smtp.host, c.smtp.auth.pass], [[], 'smtp.mail.yahoo.com', 'abcdefghijklmnop']);
  }
});

test('the contact person is optional but must be a real address', () => {
  const c = CONTACT => { const { contact, missing } = readConfig({ CONTACT }, 1); return [contact, missing.some(m => m.startsWith('CONTACT'))]; };
  assert.deepEqual(c('Pat <pat@example.com>'), [{ name: 'Pat', address: 'pat@example.com' }, false]);
  assert.deepEqual(c('pat@example.com'), [{ name: '', address: 'pat@example.com' }, false]);
  assert.deepEqual(c(undefined), [null, false]);
  assert.deepEqual(c('call Pat'), [null, true]);
});
