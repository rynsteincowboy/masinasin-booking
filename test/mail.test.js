import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createMailer } from '../src/mail.js';

for (const contact of [null, { name: 'Pat', address: 'pat.help@example.com' }])
test(`emails are really sent, ${contact ? 'and show the contact person' : 'and say not to reply'}`, async t => {
  // A tiny stand-in mail server.
  let got = '';
  const server = net.createServer(c => {
    let data = false;
    c.write('220 test\r\n');
    c.on('data', d => {
      got += d;
      if (data) { if (got.endsWith('\r\n.\r\n')) { data = false; c.write('250 ok\r\n'); } return; }
      for (const line of String(d).trim().split('\r\n')) {
        if (line === 'DATA') { data = true; c.write('354 go\r\n'); } else c.write(line === 'QUIT' ? '221 bye\r\n' : '250 ok\r\n');
      }
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const send = createMailer({ smtp: { host: '127.0.0.1', port: server.address().port, secure: false, ignoreTLS: true }, from: 'Center <noreply@example.com>', contact });
  await send({ to: 'pat@example.com', subject: 'Hello', lines: ['<b>Hi</b>'], button: { label: 'Go', url: 'https://example.com/' } });
  const text = got.replace(/=\r\n/g, '');
  assert.match(text, /RCPT TO:<pat@example.com>/);
  // plain and formatted versions
  assert.equal(text.match(contact ? /write to Pat at pat\.help@example\.com/g : /nobody checks this inbox/g).length, 2);
  const header = n => text.replace(/\r\n[ \t]+/g, ' ').match(new RegExp(`^${n}: (.*?)\\r?$`, 'm'))?.[1];
  assert.equal(header('Subject'), 'Hello');
  assert.equal(header('From'), 'Center <noreply@example.com>');
  assert.equal(header('Reply-To'), undefined);
  assert.equal(text.match(/RCPT TO/g).length, 1); // the contact is never copied in
  assert.match(text, /&lt;b&gt;Hi/);
});
