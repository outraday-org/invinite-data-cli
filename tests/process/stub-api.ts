import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Handler = (request: IncomingMessage, response: ServerResponse, url: URL) => void;

/** A local stand-in for the API: every request is recorded, `handler` answers. Nothing leaves the machine. */
export class StubApi {
  readonly requests: string[] = [];
  handler: Handler = (_request, response) => { response.writeHead(500).end(); };
  private server!: Server;
  base = '';

  async start(): Promise<this> {
    this.server = createServer((request, response) => {
      this.requests.push(`${request.method} ${request.url}`);
      this.handler(request, response, new URL(request.url ?? '/', this.base));
    });
    await new Promise<void>(resolve => this.server.listen(0, '127.0.0.1', resolve));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  /** What was asked since the last call. */
  take(): string[] {
    return this.requests.splice(0);
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>(resolve => this.server.close(() => resolve()));
  }
}

export const answer = (response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
  response.writeHead(status, { 'Content-Type': status < 400 ? 'application/json' : 'application/problem+json', ...headers });
  response.end(typeof body === 'string' ? body : JSON.stringify(body));
};
