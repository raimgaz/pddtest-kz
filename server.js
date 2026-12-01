const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const db = require("./db");

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;

const ADMIN_LOGIN = (process.env.ADMIN_LOGIN || "admin").trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin12345";
const ADMIN_SECRET =
  process.env.ADMIN_SECRET ||
  crypto
    .createHash("sha256")
    .update(`${ADMIN_LOGIN}:${ADMIN_PASSWORD}:pddtest-kz-admin-v1`)
    .digest("hex");

const ADMIN_ORIGIN = process.env.ADMIN_ORIGIN || "*";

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

// Publicly allowed static files for the student web app
const ALLOWED_PUBLIC_FILES = new Set([
  "index.html",
  "styles.css",
  "app.js",
  "manifest.json",
  "sw.js"
]);

// Load prepared questions JSON into memory & pre-compress with gzip
const QUESTIONS_JSON_PATH = path.join(ROOT, "pdd_data", "questions_prepared.json");
let questionsRawBuf = Buffer.from("[]", "utf8");
let questionsGzipBuf = zlib.gzipSync(questionsRawBuf);
let questionsCount = 0;

function loadQuestionsIntoMemory() {
  if (!fs.existsSync(QUESTIONS_JSON_PATH)) {
    console.warn("WARNING: pdd_data/questions_prepared.json not found!");
    return;
  }
  const raw = fs.readFileSync(QUESTIONS_JSON_PATH);
  const parsed = JSON.parse(raw.toString("utf8"));
  questionsCount = Array.isArray(parsed) ? parsed.length : 0;
  questionsRawBuf = raw;
  questionsGzipBuf = zlib.gzipSync(raw, { level: 6 });
  console.log(
    `Loaded ${questionsCount} questions (${(raw.length / 1024).toFixed(1)} KB raw, ${(
      questionsGzipBuf.length / 1024
    ).toFixed(1)} KB gzip)`
  );
}

// Simple in-memory rate limiter for login endpoints
const loginAttempts = new Map();
function isRateLimited(ip) {
  const now = Date.now();
  const windowMs = 5 * 60 * 1000;
  const maxAttempts = 25;
  const record = loginAttempts.get(ip) || [];
  const recent = record.filter((ts) => now - ts < windowMs);
  if (recent.length >= maxAttempts) {
    loginAttempts.set(ip, recent);
    return true;
  }
  recent.push(now);
  loginAttempts.set(ip, recent);
  return false;
}

// Track last seen updates in memory so we only write to DB once per 60s per user
const lastSeenWriteMap = new Map();

function getClientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (fwd) return String(fwd).split(",")[0].trim();
  return req.socket.remoteAddress || "";
}

function safeStringEqual(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signAdminToken(login) {
  const payload = {
    role: "admin",
    login,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", ADMIN_SECRET).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyAdminToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  const expectedSig = crypto.createHmac("sha256", ADMIN_SECRET).update(encoded).digest("base64url");
  if (!safeStringEqual(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload || payload.role !== "admin" || Date.now() > Number(payload.exp)) return null;
    return payload;
  } catch {
    return null;
  }
}

function setCorsHeaders(req, res) {
  const reqOrigin = req.headers.origin;
  if (ADMIN_ORIGIN === "*") {
    res.setHeader("Access-Control-Allow-Origin", reqOrigin || "*");
  } else {
    const allowed = ADMIN_ORIGIN.split(",").map((s) => s.trim());
    if (reqOrigin && allowed.includes(reqOrigin)) {
      res.setHeader("Access-Control-Allow-Origin", reqOrigin);
    } else if (allowed.length > 0) {
      res.setHeader("Access-Control-Allow-Origin", allowed[0]);
    }
  }
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Device-Id");
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > 256 * 1024) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Некорректный JSON в запросе"), { statusCode: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function getBearerToken(req, urlObj) {
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) {
    return auth.slice(7).trim();
  }
  if (urlObj && urlObj.searchParams.get("token")) {
    return urlObj.searchParams.get("token").trim();
  }
  return "";
}

async function authenticateStudent(req, urlObj, requireDeviceHeader = true) {
  const token = getBearerToken(req, urlObj);
  if (!token) {
    return { error: "Требуется авторизация", code: "NO_TOKEN", status: 401 };
  }
  const user = await db.getUserBySessionToken(token);
  if (!user) {
    return {
      error: "Сессия недействительна или завершена администратором. Войдите снова.",
      code: "SESSION_INVALID",
      status: 401
    };
  }
  if (!user.is_active) {
    return {
      error: "Ваш аккаунт заблокирован администратором.",
      code: "ACCOUNT_DISABLED",
      status: 403
    };
  }
  if (user.expires_at && new Date(user.expires_at).getTime() < Date.now()) {
    return {
      error: "Срок действия доступа истёк. Обратитесь к администратору.",
      code: "ACCOUNT_EXPIRED",
      status: 403
    };
  }

  const deviceId = String(
    req.headers["x-device-id"] || (urlObj && urlObj.searchParams.get("deviceId")) || ""
  ).trim();

  if (requireDeviceHeader && (!deviceId || user.device_id !== deviceId)) {
    return {
      error: "Доступ с этого устройства отклонён. Аккаунт привязан к другому устройству.",
      code: "DEVICE_MISMATCH",
      status: 401
    };
  }

  // Throttled last_seen_at update (once per 60s per user)
  const lastTouch = lastSeenWriteMap.get(user.id) || 0;
  if (Date.now() - lastTouch > 60 * 1000) {
    lastSeenWriteMap.set(user.id, Date.now());
    db.touchUserSeen(user.id, getClientIp(req)).catch(() => {});
  }

  return { user };
}

function requireAdmin(req) {
  const token = getBearerToken(req);
  const payload = verifyAdminToken(token);
  if (!payload) return null;
  return payload;
}

async function handleApiRequest(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method;

  // ==================== HEALTH ====================
  if (method === "GET" && (pathname === "/health" || pathname === "/ping")) {
    return sendJson(res, 200, {
      ok: true,
      questions: questionsCount,
      storage: db.getStorageMode()
    });
  }

  // ==================== STUDENT AUTH ====================
  if (method === "POST" && pathname === "/api/auth/login") {
    const ip = getClientIp(req);
    if (isRateLimited(ip)) {
      return sendJson(res, 429, {
        error: "Слишком много попыток входа. Подождите 5 минут и попробуйте снова."
      });
    }

    const body = await readJsonBody(req);
    const login = String(body.login || "").trim();
    const password = String(body.password || "");
    const deviceId = String(body.deviceId || "").trim();
    const deviceLabel = String(body.deviceLabel || "").trim() || "Браузер";

    if (!login || !password) {
      return sendJson(res, 400, { error: "Введите логин и пароль." });
    }
    if (!deviceId || deviceId.length < 8 || deviceId.length > 128) {
      return sendJson(res, 400, { error: "Не удалось определить идентификатор устройства." });
    }

    const user = await db.getUserByLogin(login);
    if (!user || !db.verifyPassword(password, user.password_hash)) {
      return sendJson(res, 401, { error: "Неверный логин или пароль." });
    }

    if (!user.is_active) {
      return sendJson(res, 403, { error: "Аккаунт заблокирован администратором." });
    }

    if (user.expires_at && new Date(user.expires_at).getTime() < Date.now()) {
      return sendJson(res, 403, { error: "Срок действия вашего доступа истёк." });
    }

    // STRICT 1-DEVICE ENFORCEMENT
    const alreadyBound = Boolean(user.device_id);
    if (alreadyBound && user.device_id !== deviceId) {
      return sendJson(res, 403, {
        code: "DEVICE_LOCKED",
        boundDevice: user.device_label || "другое устройство",
        error: `К этому аккаунту уже привязано другое устройство (${
          user.device_label || "неизвестное устройство"
        }). Доступ разрешён только с 1 устройства. Обратитесь к администратору для сброса привязки.`
      });
    }

    const { token, user: safeUser } = await db.bindDeviceAndStartSession(user.id, {
      deviceId,
      deviceLabel,
      ip,
      alreadyBound
    });

    return sendJson(res, 200, {
      token,
      user: safeUser,
      totalQuestions: questionsCount
    });
  }

  if (method === "GET" && pathname === "/api/auth/me") {
    const authRes = await authenticateStudent(req, urlObj, true);
    if (authRes.error) {
      return sendJson(res, authRes.status, { error: authRes.error, code: authRes.code });
    }
    return sendJson(res, 200, {
      user: db.sanitizeUser(authRes.user),
      totalQuestions: questionsCount
    });
  }

  if (method === "POST" && pathname === "/api/auth/logout") {
    const authRes = await authenticateStudent(req, urlObj, false);
    if (authRes.user) {
      await db.clearUserSession(authRes.user.id);
    }
    return sendJson(res, 200, { ok: true });
  }

  // ==================== PROTECTED QUESTIONS API ====================
  if (method === "GET" && pathname === "/api/questions") {
    const authRes = await authenticateStudent(req, urlObj, true);
    if (authRes.error) {
      return sendJson(res, authRes.status, { error: authRes.error, code: authRes.code });
    }
    const acceptEnc = String(req.headers["accept-encoding"] || "");
    if (acceptEnc.includes("gzip")) {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Encoding": "gzip",
        "Cache-Control": "private, no-store"
      });
      return res.end(questionsGzipBuf);
    }
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store"
    });
    return res.end(questionsRawBuf);
  }

  // ==================== ADMIN AUTH & MANAGEMENT API ====================
  if (method === "POST" && pathname === "/api/admin/login") {
    const ip = getClientIp(req);
    if (isRateLimited(ip)) {
      return sendJson(res, 429, { error: "Слишком много попыток входа. Подождите 5 минут." });
    }
    const body = await readJsonBody(req);
    const login = String(body.login || "").trim();
    const password = String(body.password || "");

    if (!safeStringEqual(login, ADMIN_LOGIN) || !safeStringEqual(password, ADMIN_PASSWORD)) {
      return sendJson(res, 401, { error: "Неверный логин или пароль администратора." });
    }

    const token = signAdminToken(ADMIN_LOGIN);
    return sendJson(res, 200, {
      token,
      admin: { login: ADMIN_LOGIN },
      storage: db.getStorageMode(),
      totalQuestions: questionsCount
    });
  }

  if (pathname.startsWith("/api/admin/")) {
    const admin = requireAdmin(req);
    if (!admin) {
      return sendJson(res, 401, { error: "Требуется авторизация администратора." });
    }

    if (method === "GET" && pathname === "/api/admin/stats") {
      const users = await db.listUsers();
      const now = Date.now();
      const activeUsers = users.filter(
        (u) => u.is_active && (!u.expires_at || new Date(u.expires_at).getTime() > now)
      ).length;
      const boundDevices = users.filter((u) => u.device_bound).length;
      const onlineRecently = users.filter(
        (u) => u.last_seen_at && now - new Date(u.last_seen_at).getTime() < 10 * 60 * 1000
      ).length;

      return sendJson(res, 200, {
        totalQuestions: questionsCount,
        totalUsers: users.length,
        activeUsers,
        boundDevices,
        onlineRecently,
        storageMode: db.getStorageMode()
      });
    }

    if (method === "GET" && pathname === "/api/admin/users") {
      const users = await db.listUsers();
      return sendJson(res, 200, { users });
    }

    if (method === "POST" && pathname === "/api/admin/users") {
      const body = await readJsonBody(req);
      const user = await db.createUser({
        login: body.login,
        password: body.password,
        note: body.note,
        expiresAt: body.expiresAt || null
      });
      return sendJson(res, 201, { user });
    }

    // Match /api/admin/users/:id/reset-device
    const resetMatch = pathname.match(/^\/api\/admin\/users\/(\d+)\/reset-device$/);
    if (method === "POST" && resetMatch) {
      const user = await db.resetUserDevice(Number(resetMatch[1]));
      return sendJson(res, 200, { user });
    }

    // Match /api/admin/users/:id
    const userMatch = pathname.match(/^\/api\/admin\/users\/(\d+)$/);
    if (userMatch) {
      const targetId = Number(userMatch[1]);
      if (method === "PATCH") {
        const body = await readJsonBody(req);
        const user = await db.updateUser(targetId, {
          password: body.password,
          note: body.note,
          isActive: body.isActive,
          expiresAt: body.expiresAt
        });
        return sendJson(res, 200, { user });
      }
      if (method === "DELETE") {
        await db.deleteUser(targetId);
        return sendJson(res, 200, { ok: true });
      }
    }
  }

  return sendJson(res, 404, { error: "API endpoint не найден" });
}

async function handleStaticRequest(req, res, urlObj) {
  const safePath = decodeURIComponent(urlObj.pathname);

  // Authenticated local video streaming (for localhost usage with downloaded videos)
  if (safePath.startsWith("/pdd_data/videos/") && safePath.endsWith(".mp4")) {
    const authRes = await authenticateStudent(req, urlObj, false);
    if (authRes.error) {
      res.writeHead(401);
      return res.end("Unauthorized");
    }
    const videoFile = path.normalize(path.join(ROOT, safePath));
    if (!videoFile.startsWith(path.join(ROOT, "pdd_data", "videos"))) {
      res.writeHead(403);
      return res.end("Forbidden");
    }
    return streamFileWithRange(req, res, videoFile, "video/mp4");
  }

  const relFile = safePath === "/" ? "index.html" : safePath.replace(/^\/+/, "");
  if (!ALLOWED_PUBLIC_FILES.has(relFile)) {
    res.writeHead(404);
    return res.end("Not found");
  }

  const filePath = path.join(ROOT, relFile);
  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404);
      return res.end("Not found");
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": ext === ".html" || ext === ".js" ? "no-cache" : "public, max-age=3600"
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

function streamFileWithRange(req, res, filePath, contentType) {
  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404);
      return res.end("Not found");
    }
    const total = stats.size;
    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, "").split("-");
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : total - 1;
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Accept-Ranges": "bytes",
        "Content-Length": chunkSize,
        "Content-Type": contentType
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        "Content-Length": total,
        "Content-Type": contentType,
        "Accept-Ranges": "bytes"
      });
      fs.createReadStream(filePath).pipe(res);
    }
  });
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(req, res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  try {
    if (
      urlObj.pathname.startsWith("/api/") ||
      urlObj.pathname === "/health" ||
      urlObj.pathname === "/ping"
    ) {
      await handleApiRequest(req, res, urlObj);
      return;
    }
    await handleStaticRequest(req, res, urlObj);
  } catch (err) {
    console.error("Server error:", err);
    if (!res.headersSent) {
      sendJson(res, err.statusCode || 500, {
        error: err.message || "Внутренняя ошибка сервера"
      });
    }
  }
});

async function bootstrap() {
  loadQuestionsIntoMemory();
  await db.initDb();

  server.listen(PORT, () => {
    console.log(`PDDTest student + API server running on http://localhost:${PORT}`);
    console.log(
      `Admin credentials: login="${ADMIN_LOGIN}" (${
        process.env.ADMIN_PASSWORD ? "from ADMIN_PASSWORD env" : "DEFAULT — set ADMIN_PASSWORD in Render!"
      })`
    );

    const externalUrl = process.env.RENDER_EXTERNAL_URL;
    if (externalUrl) {
      const pingUrl = `${externalUrl.replace(/\/$/, "")}/health`;
      console.log(`Keep-alive enabled: pinging ${pingUrl} every 14 minutes`);
      setInterval(() => {
        https
          .get(pingUrl, (resp) => {
            resp.resume();
          })
          .on("error", (err) => {
            console.error("Keep-alive ping error:", err.message);
          });
      }, 14 * 60 * 1000);
    }
  });
}

bootstrap().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
