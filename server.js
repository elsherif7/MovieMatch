/*
 * Tiny static server + QR code for MovieMatch.
 *
 *   npm install
 *   npm start                      -> serves the site and prints a QR code for your wifi address
 *   npm start -- https://my.site   -> prints/serves a QR code for a URL you already host
 *
 * Open http://localhost:3000/qr on your laptop to show a big QR code on the projector.
 * Phones must be on the same network as this laptop (unless you pass a public URL).
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const QRCode = require("qrcode");

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json", ".png": "image/png", ".webmanifest": "application/manifest+json", ".mp3": "audio/mpeg", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon"
};
// Only the website is public. Server code, scripts and dependencies are never served.
const PRIVATE = ["server.js", "package.json", "package-lock.json", "tools", "node_modules", "README.md"];

function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === "IPv4" && !i.internal) out.push(`http://${i.address}:${PORT}`);
    }
  }
  // Prefer typical home/campus ranges first
  return out.sort((a, b) => Number(/\/\/(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(b)) - Number(/\/\/(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a)));
}

const publicUrl = process.argv[2] || process.env.PUBLIC_URL || null;
const urls = publicUrl ? [publicUrl] : lanUrls();
const shareUrl = urls[0] || `http://localhost:${PORT}`;

async function qrPage() {
  const svg = await QRCode.toString(shareUrl, { type: "svg", margin: 2, color: { dark: "#0c0d1a", light: "#ffffff" } });
  const others = urls.slice(1).map(u => `<li>${u}</li>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Scan to open MovieMatch</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0d1a;color:#f1f0f7;font-family:system-ui,sans-serif;text-align:center}
main{padding:24px}h1{font-size:clamp(28px,5vw,56px);margin:0 0 8px;letter-spacing:-.02em}
p{color:#9b9dbd;font-size:clamp(16px,2.2vw,24px);margin:0 0 24px}
.qr{width:min(70vh,86vw);background:#fff;border-radius:20px;padding:8px;margin:0 auto}.qr svg{display:block;width:100%;height:auto}
code{display:block;margin-top:20px;font-size:clamp(18px,2.6vw,32px);color:#ffc53d}
ul{color:#9b9dbd;list-style:none;padding:0;font-size:14px}</style></head><body><main>
<h1>Scan to try MovieMatch</h1><p>Point your phone camera at the code</p>
<div class="qr">${svg}</div><code>${shareUrl}</code>
${others ? `<ul>Other addresses on this laptop:${others}</ul>` : ""}</main></body></html>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    let rel = decodeURIComponent(url.pathname);
    if (rel === "/qr") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(await qrPage());
    }
    if (rel === "/") rel = "/index.html";
    const file = path.normalize(path.join(ROOT, rel));
    const top = path.relative(ROOT, file).split(path.sep)[0];
    if (!file.startsWith(ROOT + path.sep) || PRIVATE.includes(top) || top.startsWith(".") ||
        !TYPES[path.extname(file).toLowerCase()] || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file).toLowerCase()], "Cache-Control": "no-cache" });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(400); res.end("Bad request");
  }
});

server.listen(PORT, "0.0.0.0", async () => {
  console.log(`\nMovieMatch is running.\n  On this laptop: http://localhost:${PORT}`);
  urls.forEach(u => console.log(`  Phones (same wifi): ${u}`));
  console.log(`  Big QR for the projector: http://localhost:${PORT}/qr\n`);
  if (!publicUrl && !urls.length) console.log("No network address found. Connect to wifi, then restart.\n");
  console.log(await QRCode.toString(shareUrl, { type: "terminal", small: true }));
  console.log(`QR code points to: ${shareUrl}`);
  if (!publicUrl) console.log("If phones cannot open it: wifi may block device-to-device traffic, or the firewall is blocking Node.");
});
