import assert from 'node:assert/strict';
import { createServer } from 'node:net';

// An ephemeral loopback-only SMTP peer. Captured messages stay in memory and
// are never printed or written; no AUTH, relay or external recipient exists.
export async function smtpSink() {
  const messages = [];
  const sockets = new Set();
  const server = createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let buffer = ''; let data = false; let message = ''; let recipient;
    socket.write('220 localhost ESMTP\r\n');
    socket.on('data', chunk => {
      buffer += chunk.toString();
      assert.ok(buffer.length + message.length < 256_000, 'Synthetic SMTP payload bound');
      while (buffer.includes('\r\n')) {
        const position = buffer.indexOf('\r\n');
        const line = buffer.slice(0, position); buffer = buffer.slice(position + 2);
        if (data) {
          if (line === '.') {
            messages.push({ recipient, body: message }); data = false; message = '';
            socket.write('250 accepted\r\n');
          } else message += line.replace(/^\.\./, '.') + '\r\n';
        } else if (/^EHLO|^HELO/.test(line)) socket.write('250-localhost\r\n250 8BITMIME\r\n');
        else if (/^MAIL FROM:/.test(line)) socket.write('250 sender\r\n');
        else if (/^RCPT TO:/.test(line)) {
          recipient = line.slice(8).trim().replace(/^<|>$/g, '');
          assert.match(recipient, /@example\.invalid$/, 'Only synthetic SMTP recipients');
          socket.write('250 recipient\r\n');
        } else if (line === 'DATA') { data = true; socket.write('354 send data\r\n'); }
        else if (line === 'QUIT') socket.end('221 bye\r\n');
        else if (line === 'RSET' || line === 'NOOP') socket.write('250 ok\r\n');
        else socket.write('502 unsupported\r\n');
      }
    });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return {
    port: server.address().port,
    messages,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise(done => server.close(done));
    },
  };
}

export function recoveryLink(message, origin) {
  // Symfony uses quoted-printable for the generated multipart mail.
  const text = message.body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replaceAll('&amp;', '&');
  const match = text.match(/https?:\/\/[^\s"<>]+\/recuperar-acceso#[^\s"<>]+/);
  assert.ok(match, 'Delivered SMTP mail must contain a recovery link');
  const url = new URL(match[0]); assert.equal(url.origin, origin);
  assert.equal(url.search, ''); assert.equal(url.pathname, '/recuperar-acceso');
  const values = new URLSearchParams(url.hash.slice(1));
  assert.match(values.get('token'), /^[a-f0-9]{64}$/);
  return { email: values.get('email'), token: values.get('token') };
}
