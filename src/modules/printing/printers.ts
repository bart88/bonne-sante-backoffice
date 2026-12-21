import { createConnection } from "node:net";

/** Sends raw bytes to a network printer. Resolves null on success or a non-PII error class. */
export function sendRaw(host: string, port: number, bytes: Buffer, timeoutMs = 3000): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    let finished = false;
    const finish = (err: string | null) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(err);
    };
    const socket = createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.on("connect", () => {
      socket.end(bytes, () => { finished = true; });
    });
    socket.on("close", () => finish(finished ? null : "connection_closed"));
    socket.on("timeout", () => finish(finished ? null : "timeout"));
    socket.on("error", (err: NodeJS.ErrnoException) => {
      const code = typeof err.code === "string" && /^[A-Z_]{3,30}$/.test(err.code) ? err.code : "network_error";
      finish(finished ? null : code);
    });
  });
}
