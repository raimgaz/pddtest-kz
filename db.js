const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

let pgPool = null;
let storageMode = "json";

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, keyHex] = storedHash.split(":");
  const keyBuf = Buffer.from(keyHex, "hex");
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function generateToken() {
  return crypto.randomBytes(32).toString("hex");
}

function ensureJsonFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(USERS_FILE)) {
    fs.writeFileSync(USERS_FILE, JSON.stringify({ nextId: 1, users: [] }, null, 2), "utf8");
  }
}

function readJsonStore() {
  ensureJsonFile();
  try {
    const raw = fs.readFileSync(USERS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.users)) {
      return parsed;
    }
  } catch (err) {
    console.error("Failed reading users.json:", err.message);
  }
  return { nextId: 1, users: [] };
}

function writeJsonStore(store) {
  ensureJsonFile();
  const tmpFile = `${USERS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), "utf8");
  fs.renameSync(tmpFile, USERS_FILE);
}

async function initDb() {
  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl) {
    const { Pool } = require("pg");
    pgPool = new Pool({
      connectionString: dbUrl,
      ssl: dbUrl.includes("localhost") || dbUrl.includes("127.0.0.1")
        ? false
        : { rejectUnauthorized: false }
    });
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        login TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        expires_at TIMESTAMPTZ,
        device_id TEXT,
        device_label TEXT,
        device_bound_at TIMESTAMPTZ,
        session_token TEXT,
        last_login_at TIMESTAMPTZ,
        last_seen_at TIMESTAMPTZ,
        last_ip TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    storageMode = "postgresql";
    console.log("Auth DB initialized: PostgreSQL");
  } else {
    ensureJsonFile();
    storageMode = "json";
    console.log(`Auth DB initialized: Local JSON (${USERS_FILE})`);
  }
}

function getStorageMode() {
  return storageMode;
}

function sanitizeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    login: u.login,
    note: u.note || "",
    is_active: Boolean(u.is_active),
    expires_at: u.expires_at ? new Date(u.expires_at).toISOString() : null,
    device_bound: Boolean(u.device_id),
    device_label: u.device_label || null,
    device_bound_at: u.device_bound_at ? new Date(u.device_bound_at).toISOString() : null,
    has_active_session: Boolean(u.session_token),
    last_login_at: u.last_login_at ? new Date(u.last_login_at).toISOString() : null,
    last_seen_at: u.last_seen_at ? new Date(u.last_seen_at).toISOString() : null,
    last_ip: u.last_ip || null,
    created_at: u.created_at ? new Date(u.created_at).toISOString() : null
  };
}

async function listUsers() {
  if (pgPool) {
    const res = await pgPool.query("SELECT * FROM users ORDER BY id DESC");
    return res.rows.map(sanitizeUser);
  }
  const store = readJsonStore();
  return store.users
    .slice()
    .sort((a, b) => b.id - a.id)
    .map(sanitizeUser);
}

async function getUserByLogin(login) {
  const norm = String(login || "").trim().toLowerCase();
  if (!norm) return null;
  if (pgPool) {
    const res = await pgPool.query("SELECT * FROM users WHERE LOWER(login) = $1 LIMIT 1", [norm]);
    return res.rows[0] || null;
  }
  const store = readJsonStore();
  return store.users.find((u) => String(u.login).toLowerCase() === norm) || null;
}

async function getUserById(id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  if (pgPool) {
    const res = await pgPool.query("SELECT * FROM users WHERE id = $1 LIMIT 1", [numId]);
    return res.rows[0] || null;
  }
  const store = readJsonStore();
  return store.users.find((u) => u.id === numId) || null;
}

async function getUserBySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  if (pgPool) {
    const res = await pgPool.query("SELECT * FROM users WHERE session_token = $1 LIMIT 1", [token]);
    return res.rows[0] || null;
  }
  const store = readJsonStore();
  return store.users.find((u) => u.session_token === token) || null;
}

async function createUser({ login, password, note = "", expiresAt = null }) {
  const normLogin = String(login || "").trim().toLowerCase();
  if (!normLogin || normLogin.length < 3 || normLogin.length > 64) {
    throw Object.assign(new Error("Логин должен быть от 3 до 64 символов"), { statusCode: 400 });
  }
  if (!/^[a-z0-9._@-]+$/i.test(normLogin)) {
    throw Object.assign(
      new Error("Логин может содержать только латинские буквы, цифры и символы . _ - @"),
      { statusCode: 400 }
    );
  }
  if (!password || String(password).length < 4 || String(password).length > 128) {
    throw Object.assign(new Error("Пароль должен быть от 4 до 128 символов"), { statusCode: 400 });
  }

  let parsedExpires = null;
  if (expiresAt) {
    const dt = new Date(expiresAt);
    if (Number.isNaN(dt.getTime())) {
      throw Object.assign(new Error("Некорректная дата окончания доступа"), { statusCode: 400 });
    }
    parsedExpires = dt.toISOString();
  }

  const passwordHash = hashPassword(password);
  const cleanNote = String(note || "").trim().slice(0, 200);

  if (pgPool) {
    try {
      const res = await pgPool.query(
        `INSERT INTO users (login, password_hash, note, is_active, expires_at)
         VALUES ($1, $2, $3, TRUE, $4)
         RETURNING *`,
        [normLogin, passwordHash, cleanNote, parsedExpires]
      );
      return sanitizeUser(res.rows[0]);
    } catch (err) {
      if (err.code === "23505") {
        throw Object.assign(new Error("Пользователь с таким логином уже существует"), { statusCode: 409 });
      }
      throw err;
    }
  }

  const store = readJsonStore();
  if (store.users.some((u) => String(u.login).toLowerCase() === normLogin)) {
    throw Object.assign(new Error("Пользователь с таким логином уже существует"), { statusCode: 409 });
  }
  const newUser = {
    id: store.nextId++,
    login: normLogin,
    password_hash: passwordHash,
    note: cleanNote,
    is_active: true,
    expires_at: parsedExpires,
    device_id: null,
    device_label: null,
    device_bound_at: null,
    session_token: null,
    last_login_at: null,
    last_seen_at: null,
    last_ip: null,
    created_at: new Date().toISOString()
  };
  store.users.push(newUser);
  writeJsonStore(store);
  return sanitizeUser(newUser);
}

async function updateUser(id, updates) {
  const existing = await getUserById(id);
  if (!existing) {
    throw Object.assign(new Error("Пользователь не найден"), { statusCode: 404 });
  }

  const nextNote =
    updates.note !== undefined ? String(updates.note || "").trim().slice(0, 200) : existing.note;
  const nextActive =
    updates.isActive !== undefined ? Boolean(updates.isActive) : Boolean(existing.is_active);

  let nextExpires = existing.expires_at;
  if (updates.expiresAt !== undefined) {
    if (!updates.expiresAt) {
      nextExpires = null;
    } else {
      const dt = new Date(updates.expiresAt);
      if (Number.isNaN(dt.getTime())) {
        throw Object.assign(new Error("Некорректная дата окончания"), { statusCode: 400 });
      }
      nextExpires = dt.toISOString();
    }
  }

  let nextPasswordHash = existing.password_hash;
  let nextSessionToken = existing.session_token;

  if (updates.password !== undefined && updates.password !== "") {
    if (String(updates.password).length < 4 || String(updates.password).length > 128) {
      throw Object.assign(new Error("Пароль должен быть от 4 до 128 символов"), { statusCode: 400 });
    }
    nextPasswordHash = hashPassword(updates.password);
    // Invalidate current session when password changes
    nextSessionToken = null;
  }

  if (!nextActive) {
    nextSessionToken = null;
  }

  if (pgPool) {
    const res = await pgPool.query(
      `UPDATE users
       SET note = $1, is_active = $2, expires_at = $3, password_hash = $4, session_token = $5
       WHERE id = $6
       RETURNING *`,
      [nextNote, nextActive, nextExpires, nextPasswordHash, nextSessionToken, existing.id]
    );
    return sanitizeUser(res.rows[0]);
  }

  const store = readJsonStore();
  const idx = store.users.findIndex((u) => u.id === existing.id);
  store.users[idx] = {
    ...store.users[idx],
    note: nextNote,
    is_active: nextActive,
    expires_at: nextExpires,
    password_hash: nextPasswordHash,
    session_token: nextSessionToken
  };
  writeJsonStore(store);
  return sanitizeUser(store.users[idx]);
}

async function resetUserDevice(id) {
  const existing = await getUserById(id);
  if (!existing) {
    throw Object.assign(new Error("Пользователь не найден"), { statusCode: 404 });
  }

  if (pgPool) {
    const res = await pgPool.query(
      `UPDATE users
       SET device_id = NULL, device_label = NULL, device_bound_at = NULL, session_token = NULL
       WHERE id = $1
       RETURNING *`,
      [existing.id]
    );
    return sanitizeUser(res.rows[0]);
  }

  const store = readJsonStore();
  const idx = store.users.findIndex((u) => u.id === existing.id);
  store.users[idx] = {
    ...store.users[idx],
    device_id: null,
    device_label: null,
    device_bound_at: null,
    session_token: null
  };
  writeJsonStore(store);
  return sanitizeUser(store.users[idx]);
}

async function deleteUser(id) {
  const existing = await getUserById(id);
  if (!existing) {
    throw Object.assign(new Error("Пользователь не найден"), { statusCode: 404 });
  }

  if (pgPool) {
    await pgPool.query("DELETE FROM users WHERE id = $1", [existing.id]);
    return true;
  }

  const store = readJsonStore();
  store.users = store.users.filter((u) => u.id !== existing.id);
  writeJsonStore(store);
  return true;
}

async function bindDeviceAndStartSession(userId, { deviceId, deviceLabel, ip, alreadyBound }) {
  const now = new Date().toISOString();
  const sessionToken = generateToken();
  const cleanLabel = String(deviceLabel || "Неизвестное устройство").slice(0, 120);

  if (pgPool) {
    if (alreadyBound) {
      const res = await pgPool.query(
        `UPDATE users
         SET session_token = $1, last_login_at = $2, last_seen_at = $2, last_ip = $3, device_label = $4
         WHERE id = $5
         RETURNING *`,
        [sessionToken, now, ip || null, cleanLabel, userId]
      );
      return { token: sessionToken, user: sanitizeUser(res.rows[0]) };
    }
    const res = await pgPool.query(
      `UPDATE users
       SET device_id = $1, device_label = $2, device_bound_at = $3,
           session_token = $4, last_login_at = $3, last_seen_at = $3, last_ip = $5
       WHERE id = $6
       RETURNING *`,
      [deviceId, cleanLabel, now, sessionToken, ip || null, userId]
    );
    return { token: sessionToken, user: sanitizeUser(res.rows[0]) };
  }

  const store = readJsonStore();
  const idx = store.users.findIndex((u) => u.id === userId);
  if (idx === -1) throw new Error("User not found");
  const cur = store.users[idx];
  store.users[idx] = {
    ...cur,
    device_id: alreadyBound ? cur.device_id : deviceId,
    device_label: cleanLabel,
    device_bound_at: alreadyBound ? cur.device_bound_at : now,
    session_token: sessionToken,
    last_login_at: now,
    last_seen_at: now,
    last_ip: ip || null
  };
  writeJsonStore(store);
  return { token: sessionToken, user: sanitizeUser(store.users[idx]) };
}

async function touchUserSeen(userId, ip) {
  const now = new Date().toISOString();
  if (pgPool) {
    await pgPool.query(
      "UPDATE users SET last_seen_at = $1, last_ip = COALESCE($2, last_ip) WHERE id = $3",
      [now, ip || null, userId]
    );
    return;
  }
  const store = readJsonStore();
  const idx = store.users.findIndex((u) => u.id === userId);
  if (idx !== -1) {
    store.users[idx].last_seen_at = now;
    if (ip) store.users[idx].last_ip = ip;
    writeJsonStore(store);
  }
}

async function clearUserSession(userId) {
  if (pgPool) {
    await pgPool.query("UPDATE users SET session_token = NULL WHERE id = $1", [userId]);
    return;
  }
  const store = readJsonStore();
  const idx = store.users.findIndex((u) => u.id === userId);
  if (idx !== -1) {
    store.users[idx].session_token = null;
    writeJsonStore(store);
  }
}

module.exports = {
  initDb,
  getStorageMode,
  verifyPassword,
  sanitizeUser,
  listUsers,
  getUserByLogin,
  getUserById,
  getUserBySessionToken,
  createUser,
  updateUser,
  resetUserDevice,
  deleteUser,
  bindDeviceAndStartSession,
  touchUserSeen,
  clearUserSession
};
