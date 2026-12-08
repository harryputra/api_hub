// Upstream tiruan PoC ADR-001: menggantikan Data Service di belakang APISIX agar yang diukur
// hanya gateway. Latensi tetap (POC_LATENCY_MS) untuk PoC-4, dan penghitung request yang benar-
// benar sampai ke upstream untuk membuktikan penolakan terjadi di gateway (PoC-2, PoC-3).
// Hanya modul bawaan Node. Jalur /__poc/* tidak dirutekan gateway; harness membacanya lewat port
// host loopback.
//
// Header X-Poc-Behavior memicu galat buatan gateway untuk menilai plugin apihub-problem:
//   reset  koneksi diputus tanpa respons (gateway 502)
//   slow   respons ditahan melewati timeout baca gateway 8 detik (gateway 504)
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 3000);
const latencyMs = Number(process.env.POC_LATENCY_MS ?? 20);
const SLOW_MS = 9_000;

const counts = new Map();
let total = 0;

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

const server = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://upstream').pathname;
  if (path === '/api/health') {
    send(res, 200, { status: 'ok' });
    return;
  }
  if (path === '/__poc/stats') {
    send(res, 200, { total, paths: Object.fromEntries(counts) });
    return;
  }

  total += 1;
  counts.set(path, (counts.get(path) ?? 0) + 1);
  const behavior = req.headers['x-poc-behavior'];
  if (behavior === 'reset') {
    req.socket.destroy();
    return;
  }
  const delay = behavior === 'slow' ? SLOW_MS : latencyMs;
  setTimeout(() => {
    if (res.destroyed) return;
    send(res, 200, {
      data: [],
      meta: { page_size: 0, next_cursor: null },
      request_id: req.headers['x-request-id'] ?? null,
    });
  }, delay);
});

// Lebih lama dari keepalive upstream nginx agar koneksi tidak diputus sepihak di tengah beban.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.listen(port, '0.0.0.0', () => {
  console.log(JSON.stringify({ msg: 'poc-upstream siap', port, latency_ms: latencyMs }));
});

function shutdown() {
  server.close(() => process.exit(0));
  server.closeAllConnections();
  setTimeout(() => process.exit(0), 2_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
