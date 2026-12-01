const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.ADMIN_PORT || process.env.PORT) || 3001;
const ROOT = __dirname;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8"
};

const server = http.createServer((req, res) => {
  const safePath = decodeURIComponent((req.url || "/").split("?")[0]);
  const rel = safePath === "/" ? "index.html" : safePath.replace(/^\/+/, "");
  const filePath = path.join(ROOT, rel);
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404);
      return res.end("Not found");
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, () => {
  console.log(`Admin panel site running on http://localhost:${PORT}`);
});
