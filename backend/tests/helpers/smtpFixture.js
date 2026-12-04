import { createServer } from "node:net";
import { setTimeout } from "node:timers/promises";

// Local test-only SMTP server: captures accepted messages in memory. No delivery.
export async function startSmtpFixture() {
  const messages = [],
    sockets = new Set();
  let reject = false;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.setEncoding("utf8");
    socket.write("220 localhost test SMTP\r\n");
    let buffer = "",
      data = false,
      lines = [];
    socket.on("data", (chunk) => {
      buffer += chunk;
      while (buffer.includes("\r\n")) {
        const end = buffer.indexOf("\r\n"),
          line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data) {
          if (line !== ".") {
            lines.push(line.replace(/^\.\./, "."));
            continue;
          }
          data = false;
          if (reject) socket.write("550 test delivery refused\r\n");
          else {
            messages.push(lines.join("\r\n"));
            socket.write("250 accepted\r\n");
          }
          lines = [];
        } else if (/^EHLO|^HELO/i.test(line))
          socket.write("250-localhost\r\n250 SIZE 16384\r\n");
        else if (/^DATA$/i.test(line)) {
          data = true;
          socket.write("354 send message\r\n");
        } else if (/^QUIT$/i.test(line)) {
          socket.end("221 bye\r\n");
        } else socket.write("250 OK\r\n");
      }
    });
    socket.on("error", () => {});
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    config: {
      host: "127.0.0.1",
      port: server.address().port,
      secure: false,
      requireTLS: false,
      from: "rio@example.invalid",
    },
    messages,
    reject(value) {
      reject = value;
    },
    async proof(index, purpose) {
      for (let i = 0; i < 150 && messages.length <= index; i++)
        await setTimeout(20);
      if (!messages[index]) throw Error("Local email was not captured");
      const message = messages[index],
        split = message.indexOf("\r\n\r\n");
      const body = Buffer.from(
        message.slice(split + 4).replace(/\s/g, ""),
        "base64",
      ).toString("utf8");
      const pattern = new RegExp(`#${purpose}=([A-Za-z0-9_-]{43})`);
      const token = pattern.exec(body)?.[1];
      if (!token) throw Error("Expected account link was not captured");
      return token;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
