// Diagnostic control only. Does not call the ERP or change its HTTP client.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';

const server = createServer((request, response) => {
  request.resume();
  request.once('end', () => {
    response.setHeader('Content-Type', 'application/json');
    response.end('{"ok":true}');
  });
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const endpoint = 'http://127.0.0.1:' + server.address().port + '/pos/sales';
const sockets = new Set();
let created = 0;
let dispatch = 0;
const create = () => { created = performance.now(); };
const send = ({ socket }) => {
  sockets.add(socket);
  dispatch += performance.now() - created;
};
const creating = channel('undici:request:create');
const sending = channel('undici:client:sendHeaders');
creating.subscribe(create);
sending.subscribe(send);
try {
  for (const close of [false, true, false]) {
    const run = async () => {
      const response = await fetch(endpoint, {
        method: 'POST', headers: {
          'Content-Type': 'application/json', Authorization: 'Bearer ' + 'x'.repeat(300),
          'Idempotency-Key': randomUUID(), ...(close ? { Connection: 'close' } : {}),
        },
        body: JSON.stringify({ items: [{ quantity: '0.010' }] }),
      });
      if (!(await response.json()).ok) throw new Error('HTTP control failed');
    };
    for (let i = 0; i < 20; i++) await run();
    sockets.clear();
    dispatch = 0;
    const start = performance.now();
    for (let i = 0; i < 100; i++) await run();
    console.log({ close, sockets: sockets.size, dispatchMs: dispatch / 100, totalMs: (performance.now() - start) / 100 });
  }
} finally {
  creating.unsubscribe(create);
  sending.unsubscribe(send);
  server.close();
}
