import { channel } from 'node:diagnostics_channel';
import { recordPosTiming } from '../src/pos/timings';

// Only the isolated, sequential one-cashier diagnostic subscribes. No URL, header
// or body is retained. A socket observed for the first time may already be warm.
export function observeHttp() {
  let started = 0;
  let arrived = 0;
  const sockets = new WeakSet<object>();
  const sent = new WeakMap<object, number>();
  const sending = channel('undici:client:sendHeaders');
  const creating = channel('undici:request:create');
  const create = () => {
    if (started) recordPosTiming('client.create', performance.now() - started);
  };
  const response = channel('undici:request:headers');
  const connected = channel('undici:client:connected');
  const send = (event: unknown) => {
    const { socket, request } = event as { socket: object; request: object };
    recordPosTiming(sockets.has(socket) ? 'client.socket.reused' : 'client.socket.first', 0);
    sockets.add(socket);
    const now = performance.now();
    sent.set(request, now);
    if (started) recordPosTiming('client.dispatch', now - started);
  };
  const headers = (event: unknown) => {
    const at = sent.get((event as { request: object }).request);
    arrived = performance.now();
    if (at !== undefined) recordPosTiming('client.headers', arrived - at);
  };
  const connect = () => recordPosTiming('client.socket.connected', 0);
  sending.subscribe(send);
  creating.subscribe(create);
  response.subscribe(headers);
  connected.subscribe(connect);
  return {
    start() { started = performance.now(); arrived = 0; },
    resume(now: number) {
      if (arrived) recordPosTiming('client.resume', now - arrived);
    },
    close() {
      sending.unsubscribe(send);
      creating.unsubscribe(create);
      response.unsubscribe(headers);
      connected.unsubscribe(connect);
    },
  };
}
