import { createConnection, createServer } from 'node:net';
import { smtpSink } from '../identity/smtp-sink.mjs';

// Failure/recovery is a real SMTP peer change, not a mocked notification or RED sample.
// Both ends are exclusively owned ephemeral loopback sockets; never an external relay.
export async function controlledSmtp() {
  const sink = await smtpSink();
  let unavailable = true; let rejected = 0;
  const sockets = new Set();
  const own = socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy()); return socket;
  };
  const proxy = createServer(incoming => {
    own(incoming);
    if (unavailable) { rejected++; incoming.end('421 owned synthetic SMTP unavailable\r\n'); return; }
    const outgoing = own(createConnection({ host: '127.0.0.1', port: sink.port }));
    incoming.pipe(outgoing); outgoing.pipe(incoming);
    incoming.on('close', () => outgoing.destroy()); outgoing.on('close', () => incoming.destroy());
  });
  try { await new Promise((resolve, reject) => { proxy.once('error', reject); proxy.listen(0, '127.0.0.1', resolve); }); }
  catch (error) { await sink.close(); throw error; }
  return Object.freeze({ port: proxy.address().port, messages: sink.messages,
    rejected: () => rejected,
    repair: () => { unavailable = false; },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve, reject) => proxy.close(error => error ? reject(error) : resolve()));
      await sink.close();
    },
  });
}
