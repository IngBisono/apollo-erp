import { request } from 'node:http';

// Fetch adds Accept: */* even with empty headers. This test transport deliberately
// omits it on the wire; it cannot follow redirects or reach external services.
export function anonymousWithoutAccept(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
      url.username || url.password || url.search || url.hash)
    throw new Error('Anonymous control requires an owned loopback endpoint');
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Anonymous HTTP control unavailable'));
    const call = request(url, {
      method: 'GET', headers: {}, agent: false, signal: AbortSignal.timeout(15000),
    }, incoming => {
      const chunks = []; let size = 0;
      incoming.on('data', chunk => {
        size += chunk.length;
        if (size > 4096) { incoming.destroy(); fail(); }
        else chunks.push(chunk);
      });
      incoming.once('error', fail); incoming.once('aborted', fail);
      incoming.once('end', () => {
        try {
          const headers = new Headers();
          for (let index = 0; index < incoming.rawHeaders.length; index += 2)
            headers.append(incoming.rawHeaders[index], incoming.rawHeaders[index + 1]);
          resolve(new Response(Buffer.concat(chunks), { status: incoming.statusCode, headers }));
        } catch { fail(); }
      });
    });
    call.once('error', fail); call.end();
  });
}
