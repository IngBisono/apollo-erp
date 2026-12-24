// Stand-in for `php -S` in session-server.test.mjs: reports its port and misbehaves on demand.
import { createServer } from 'node:http';

const server = createServer((request, response) => {
  if (request.url.startsWith('/exit')) process.exit(7);
  if (request.url.startsWith('/signal')) process.kill(process.pid, 'SIGKILL');
  if (request.url.startsWith('/cut')) { request.socket.destroy(); return; }
  if (request.url.startsWith('/partial')) {
    response.writeHead(200, { 'content-length': '10' });
    response.write('a', () => response.socket.destroy());
    return;
  }
  response.writeHead(200, { connection: 'close' });
  response.end('ok');
});
server.listen(0, '127.0.0.1', () => process.stdout.write(`${server.address().port}\n`));
