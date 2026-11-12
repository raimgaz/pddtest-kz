const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp4": "video/mp4",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon"
};

const server = http.createServer((req, res) => {
  const safeUrl = decodeURIComponent((req.url || "/").split("?")[0]);

  // Lightweight endpoint for UptimeRobot / cron-job.org / self-ping
  if (safeUrl === "/health" || safeUrl === "/ping") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("OK");
  }

  let filePath = path.join(ROOT, safeUrl === "/" ? "index.html" : safeUrl);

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
    const contentType = MIME_TYPES[ext] || "application/octet-stream";

    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=86400"
    });

    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, () => {
  console.log(`PDDTest server running on port ${PORT}`);

  // Render automatically provides RENDER_EXTERNAL_URL (e.g. https://your-app.onrender.com)
  const externalUrl = process.env.RENDER_EXTERNAL_URL;
  if (externalUrl) {
    const pingUrl = `${externalUrl.replace(/\/$/, "")}/health`;
    console.log(`Keep-alive enabled: pinging ${pingUrl} every 14 minutes`);
    setInterval(() => {
      https
        .get(pingUrl, (res) => {
          res.resume();
        })
        .on("error", (err) => {
          console.error("Keep-alive ping error:", err.message);
        });
    }, 14 * 60 * 1000); // 14 minutes
  }
});
