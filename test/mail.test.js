import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createMailer } from '../src/mail.js';

test('emails are really sent, and say not to reply', async t => {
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
  const send = createMailer({ smtp: { host: '127.0.0.1', port: server.address().port, secure: false, ignoreTLS: true }, from: 'Center <noreply@example.com>' });
  await send({ to: 'pat@example.com', subject: 'Hello', lines: ['<b>Hi</b>'], button: { label: 'Go', url: 'https://example.com/' } });
  const text = got.replace(/=\r\n/g, '');
  assert.match(text, /RCPT TO:<pat@example.com>/);
  assert.equal(text.match(/nobody checks this inbox/g).length, 2); // plain and formatted versions
  assert.match(text, /&lt;b&gt;Hi/);
});
