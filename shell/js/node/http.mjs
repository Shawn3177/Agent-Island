// Node 的 http 里灵动岛用到的：收钩子的服务。真正收发的是外壳（shell/Run.cs 的 Hooks）。
import { Emitter, host, hostBytes, hostSend, onHost } from '../host.mjs';
import { Buffer } from './buffer.mjs';

class Response extends Emitter {
  writableEnded = false;
  destroyed = false;
  #status = 200;
  #headers = {};
  constructor(id) {
    super();
    this.id = id;
  }
  writeHead(status, headers = {}) {
    [this.#status, this.#headers] = [status, headers];
    return this;
  }
  end(body = '') {
    if (this.writableEnded || this.destroyed) return;
    this.writableEnded = true;
    if (!hostSend('respond', Buffer.from(body), this.id, this.#status, this.#headers)) this.destroyed = true;
    this.emit('close');
  }
}

export function createServer(handler) {
  const open = new Map();
  const server = new Emitter();
  let port = 0;
  server.address = () => ({ port });
  server.listen = (want, _host, done) => {
    try {
      port = host('listen', want);
    } catch (e) {
      return void queueMicrotask(() => server.emit('error', e));
    }
    onHost('request', (id, method, url, headers) => {
      const res = new Response(id);
      open.set(id, res);
      res.once('close', () => open.delete(id));
      handler({ method, url, headers, async *[Symbol.asyncIterator]() { yield Buffer.from(hostBytes('request-body', id)); } }, res);
    });
    onHost('request-gone', (id) => {
      const res = open.get(id);
      if (!res) return;
      res.destroyed = true;
      res.emit('close');
    });
    queueMicrotask(done);
  };
  return server;
}
export default { createServer };
