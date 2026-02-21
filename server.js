const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");
let Pool = null;
try {
  ({ Pool } = require("pg"));
} catch {
  Pool = null;
}

const HOST = "0.0.0.0";
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = __dirname;
const USER_APP_ENTRY = "user/index.html";
const STATIC_ROUTE_ALIASES = {
  "/index.html": "user/index.html",
  "/admin.html": "admin/admin.html",
  "/chat.html": "user/chat.html",
  "/global-chat.html": "user/global-chat.html",
  "/private-chat.html": "user/private-chat.html",
  "/transfer.html": "user/transfer.html",
  "/terms.html": "user/terms.html",
  "/terms-content.html": "user/terms-content.html",
  "/how-it-works.html": "user/how-it-works.html",
  "/script.js": "user/script.js",
  "/style.css": "user/style.css",
  "/chat.js": "user/chat.js",
  "/chat.css": "user/chat.css",
  "/global-chat.js": "user/global-chat.js",
  "/global-chat.css": "user/global-chat.css",
  "/private-chat.js": "user/private-chat.js",
  "/private-chat.css": "user/private-chat.css",
  "/transfer.js": "user/transfer.js",
  "/transfer.css": "user/transfer.css",
  "/admin.js": "admin/admin.js",
  "/admin.css": "admin/admin.css",
};
const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "store.json");
const STORE_DRIVER = String(process.env.STORE_DRIVER || (process.env.DATABASE_URL ? "postgres" : "file")).toLowerCase();
const DATABASE_URL = process.env.DATABASE_URL || "";

const ADMIN_PASSWORD_SALT = process.env.ADMIN_PASSWORD_SALT || "clicker-admin-v1";
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || "d1ef2fc4abc757bc47b6e3a67513ba5c3387ae9bfe364357ae9720e76c8425f6";
const ADMIN_MAX_ATTEMPTS = 5;
const ADMIN_LOCK_MS = 60 * 1000;
const USERNAME_MIN_LENGTH = 3;
const USERNAME_MAX_LENGTH = 12;
const PASSWORD_MIN_LENGTH = 4;
const PASSWORD_MAX_LENGTH = 64;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_TTL_MS = 30 * 60 * 1000;
const PROGRESS_RATE_WINDOW_MS = 10 * 1000;
const PROGRESS_RATE_MAX_REQUESTS = 80;
const PROGRESS_MIN_INTERVAL_MS = 100;
const PROGRESS_MAX_AMOUNT_PER_REQUEST = 500;
const PROGRESS_MAX_CPS = 120;
const PROGRESS_CONSTANT_TEMPO_WINDOW_MS = 60 * 1000;
const PROGRESS_CONSTANT_TEMPO_MIN_SAMPLES = 90;
const PROGRESS_CONSTANT_TEMPO_MAX_INTERVAL_STD_MS = 35;
const PROGRESS_CONSTANT_TEMPO_MAX_AMOUNT_STD = 0.2;
const PROGRESS_LOCK_BASE_MS = 2000;
const PROGRESS_LOCK_MAX_MS = 15000;
const SUSPICIOUS_EVENTS_MAX = 200;
const TRANSFER_HISTORY_MAX = 500;
const GLOBAL_CHAT_MAX_MESSAGES = 400;
const GLOBAL_CHAT_MAX_MESSAGE_LENGTH = 500;
const PRIVATE_CHAT_MAX_MESSAGES_PER_THREAD = 100;
const PRIVATE_CHAT_MAX_MESSAGE_LENGTH = 500;
const API_RATE_WINDOW_MS = Math.max(1000, Number(process.env.API_RATE_WINDOW_MS || 60 * 1000));
const API_RATE_MAX_REQUESTS = Math.max(20, Number(process.env.API_RATE_MAX_REQUESTS || 240));

const userSessions = new Map();
const adminSessions = new Map();
const progressGuards = new Map();
const apiRateGuards = new Map();
let pgPool = null;
let storeWriteQueue = Promise.resolve();
let inMemoryStore = null;

function buildInitialStore() {
  return {
    users: {},
    progress: {},
    adminLock: { attempts: 0, lockUntil: 0 },
    suspiciousEvents: [],
    transfers: [],
    globalChat: [],
    privateMessages: [],
    privateChatReads: {},
  };
}

function cloneStore(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeStore(parsed) {
  const fallback = buildInitialStore();
  return {
    users: parsed && typeof parsed.users === "object" && parsed.users ? parsed.users : fallback.users,
    progress: parsed && typeof parsed.progress === "object" && parsed.progress ? parsed.progress : fallback.progress,
    adminLock: parsed && parsed.adminLock && typeof parsed.adminLock === "object"
      ? {
          attempts: Math.max(0, Number(parsed.adminLock.attempts || 0)),
          lockUntil: Math.max(0, Number(parsed.adminLock.lockUntil || 0)),
        }
      : fallback.adminLock,
    suspiciousEvents: Array.isArray(parsed?.suspiciousEvents) ? parsed.suspiciousEvents : fallback.suspiciousEvents,
    transfers: Array.isArray(parsed?.transfers) ? parsed.transfers : fallback.transfers,
    globalChat: Array.isArray(parsed?.globalChat) ? parsed.globalChat : fallback.globalChat,
    privateMessages: Array.isArray(parsed?.privateMessages) ? parsed.privateMessages : fallback.privateMessages,
    privateChatReads: parsed && typeof parsed.privateChatReads === "object" && parsed.privateChatReads
      ? parsed.privateChatReads
      : fallback.privateChatReads,
  };
}

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    const initial = buildInitialStore();
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), "utf8");
  }
}

function readFileStore() {
  ensureDataFile();
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    return normalizeStore(JSON.parse(raw));
  } catch {
    return buildInitialStore();
  }
}

async function initializePostgresStore() {
  if (!DATABASE_URL) {
    throw new Error("STORE_DRIVER=postgres but DATABASE_URL is missing.");
  }
  if (!Pool) {
    throw new Error("Missing dependency 'pg'. Run npm install.");
  }
  pgPool = new Pool({
    connectionString: DATABASE_URL,
    ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false },
  });
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS clicker_store (
      id SMALLINT PRIMARY KEY,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const result = await pgPool.query("SELECT data FROM clicker_store WHERE id = 1");
  if (result.rows.length > 0) {
    inMemoryStore = normalizeStore(result.rows[0].data);
    return;
  }

  const migrated = fs.existsSync(DATA_FILE) ? readFileStore() : buildInitialStore();
  inMemoryStore = normalizeStore(migrated);
  await pgPool.query(
    "INSERT INTO clicker_store (id, data, updated_at) VALUES (1, $1::jsonb, NOW()) ON CONFLICT (id) DO NOTHING",
    [JSON.stringify(inMemoryStore)]
  );
}

async function initializeStore() {
  if (STORE_DRIVER === "postgres") {
    await initializePostgresStore();
    return;
  }
  inMemoryStore = readFileStore();
}

function readStore() {
  if (!inMemoryStore) inMemoryStore = buildInitialStore();
  return cloneStore(inMemoryStore);
}

function writeStore(next) {
  inMemoryStore = normalizeStore(next);
  const snapshot = cloneStore(inMemoryStore);
  if (STORE_DRIVER === "postgres") {
    storeWriteQueue = storeWriteQueue
      .then(() => pgPool.query(
        "INSERT INTO clicker_store (id, data, updated_at) VALUES (1, $1::jsonb, NOW()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()",
        [JSON.stringify(snapshot)]
      ))
      .catch((error) => {
        console.error("Postgres write error:", error?.message || error);
      });
    return;
  }
  ensureDataFile();
  fs.writeFileSync(DATA_FILE, JSON.stringify(snapshot, null, 2), "utf8");
}

function sendJSON(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function hashSha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function randomHex(bytes = 16) {
  return crypto.randomBytes(bytes).toString("hex");
}

function parseCookies(req) {
  const raw = req.headers.cookie || "";
  return raw.split(";").reduce((acc, part) => {
    const [k, ...rest] = part.trim().split("=");
    if (!k) return acc;
    acc[k] = decodeURIComponent(rest.join("="));
    return acc;
  }, {});
}

function setCookie(res, name, value, maxAgeMs) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  const maxAge = typeof maxAgeMs === "number" ? `; Max-Age=${Math.floor(maxAgeMs / 1000)}` : "";
  const cookie = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax${maxAge}${secure}`;
  const prev = res.getHeader("Set-Cookie");
  if (!prev) {
    res.setHeader("Set-Cookie", cookie);
  } else if (Array.isArray(prev)) {
    res.setHeader("Set-Cookie", [...prev, cookie]);
  } else {
    res.setHeader("Set-Cookie", [prev, cookie]);
  }
}

function clearCookie(res, name) {
  setCookie(res, name, "", 0);
}

function createUserSession(username) {
  const token = randomHex(24);
  userSessions.set(token, { username, createdAt: Date.now() });
  return token;
}

function createAdminSession() {
  const token = randomHex(24);
  adminSessions.set(token, { createdAt: Date.now() });
  return token;
}

function getUserFromSession(req) {
  const cookies = parseCookies(req);
  const token = cookies.clicker_session;
  if (!token) return null;
  const session = userSessions.get(token);
  if (!session) return null;
  if (Date.now() - session.createdAt > SESSION_TTL_MS) {
    userSessions.delete(token);
    return null;
  }
  const store = readStore();
  if (!store.users[session.username]) {
    userSessions.delete(token);
    return null;
  }
  return { token, username: session.username };
}

function isAdminSessionValid(req) {
  const cookies = parseCookies(req);
  const token = cookies.clicker_admin_session;
  if (!token) return false;
  const session = adminSessions.get(token);
  if (!session) return false;
  if (Date.now() - session.createdAt > ADMIN_SESSION_TTL_MS) {
    adminSessions.delete(token);
    return false;
  }
  return token;
}

function parseBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 256) req.destroy();
    });
    req.on("end", () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

function sanitizeUsername(value) {
  const username = String(value || "").trim();
  if (!username) return "";
  return username;
}

function validPassword(value) {
  return typeof value === "string" && value.length >= PASSWORD_MIN_LENGTH && value.length <= PASSWORD_MAX_LENGTH;
}

function validUsername(value) {
  return typeof value === "string" && value.length >= USERNAME_MIN_LENGTH && value.length <= USERNAME_MAX_LENGTH;
}

function getUsernameLengthMessage(username) {
  const len = String(username || "").length;
  if (len < USERNAME_MIN_LENGTH) {
    return `\u041f\u043e\u0442\u0440\u0435\u0431\u0438\u0442\u0435\u043b\u0441\u043a\u043e\u0442\u043e \u0438\u043c\u0435 \u0442\u0440\u044f\u0431\u0432\u0430 \u0434\u0430 \u0435 \u043c\u0438\u043d\u0438\u043c\u0443\u043c ${USERNAME_MIN_LENGTH} \u0441\u0438\u043c\u0432\u043e\u043b\u0430.`;
  }
  if (len > USERNAME_MAX_LENGTH) {
    return `\u041f\u043e\u043f\u044a\u043b\u043d\u0438 \u043c\u0430\u043a\u0441\u0438\u043c\u0443\u043c ${USERNAME_MAX_LENGTH} \u0441\u0438\u043c\u0432\u043e\u043b\u0430 \u0437\u0430 \u043f\u043e\u0442\u0440\u0435\u0431\u0438\u0442\u0435\u043b\u0441\u043a\u043e \u0438\u043c\u0435.`;
  }
  return "";
}

function getPasswordLengthMessage(password) {
  const len = typeof password === "string" ? password.length : 0;
  if (len < PASSWORD_MIN_LENGTH) {
    return `\u041f\u0430\u0440\u043e\u043b\u0430\u0442\u0430 \u0442\u0440\u044f\u0431\u0432\u0430 \u0434\u0430 \u0435 \u043c\u0438\u043d\u0438\u043c\u0443\u043c ${PASSWORD_MIN_LENGTH} \u0441\u0438\u043c\u0432\u043e\u043b\u0430.`;
  }
  if (len > PASSWORD_MAX_LENGTH) {
    return `\u041f\u0430\u0440\u043e\u043b\u0430\u0442\u0430 \u043c\u043e\u0436\u0435 \u0434\u0430 \u0435 \u043d\u0430\u0439-\u043c\u043d\u043e\u0433\u043e ${PASSWORD_MAX_LENGTH} \u0441\u0438\u043c\u0432\u043e\u043b\u0430.`;
  }
  return "";
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  const socketIp = req.socket?.remoteAddress || "";
  return socketIp || "unknown";
}

function isApiRateLimited(req) {
  const now = Date.now();
  const ip = getClientIp(req);
  const guard = apiRateGuards.get(ip) || { timestamps: [] };
  guard.timestamps = guard.timestamps.filter((at) => now - at < API_RATE_WINDOW_MS);
  guard.timestamps.push(now);
  apiRateGuards.set(ip, guard);
  return guard.timestamps.length > API_RATE_MAX_REQUESTS;
}

function getProgressGuard(username, ip) {
  const key = `${username}|${ip}`;
  if (!progressGuards.has(key)) {
    progressGuards.set(key, {
      timestamps: [],
      progressSamples: [],
      lastAt: 0,
      strikes: 0,
      lockUntil: 0,
    });
  }
  return progressGuards.get(key);
}

function getStdDev(values) {
  if (!Array.isArray(values) || values.length < 2) return 0;
  const mean = values.reduce((sum, v) => sum + Number(v || 0), 0) / values.length;
  const variance = values.reduce((sum, v) => {
    const diff = Number(v || 0) - mean;
    return sum + diff * diff;
  }, 0) / values.length;
  return Math.sqrt(Math.max(0, variance));
}

function isConstantTempoPattern(samples, now) {
  const recent = (Array.isArray(samples) ? samples : []).filter((entry) => now - Number(entry?.at || 0) <= PROGRESS_CONSTANT_TEMPO_WINDOW_MS);
  if (recent.length < PROGRESS_CONSTANT_TEMPO_MIN_SAMPLES) return false;
  if (now - Number(recent[0].at || 0) < PROGRESS_CONSTANT_TEMPO_WINDOW_MS - 1000) return false;

  const intervals = [];
  for (let i = 1; i < recent.length; i += 1) {
    intervals.push(Math.max(0, Number(recent[i].at || 0) - Number(recent[i - 1].at || 0)));
  }
  if (!intervals.length) return false;

  const intervalStd = getStdDev(intervals);
  const meanInterval = intervals.reduce((sum, v) => sum + v, 0) / intervals.length;
  if (meanInterval < 350 || meanInterval > 700) return false;
  if (intervalStd > PROGRESS_CONSTANT_TEMPO_MAX_INTERVAL_STD_MS) return false;

  const amounts = recent.map((entry) => Math.max(0, Number(entry?.amount || 0)));
  const amountStd = getStdDev(amounts);
  if (amountStd > PROGRESS_CONSTANT_TEMPO_MAX_AMOUNT_STD) return false;

  return true;
}

function logSuspiciousEvent(username, ip, reason, details = "") {
  const store = readStore();
  const events = Array.isArray(store.suspiciousEvents) ? store.suspiciousEvents : [];
  events.push({
    at: Date.now(),
    username,
    ip,
    reason,
    details: String(details || "").slice(0, 200),
  });
  if (events.length > SUSPICIOUS_EVENTS_MAX) {
    events.splice(0, events.length - SUSPICIOUS_EVENTS_MAX);
  }
  store.suspiciousEvents = events;
  writeStore(store);
}

function getTotalClickers(store) {
  return Object.values(store.progress || {}).reduce((sum, value) => {
    const n = Number(value || 0);
    if (!Number.isFinite(n) || n <= 0) return sum;
    return sum + Math.floor(n);
  }, 0);
}

function getRankTierByPercent(percent) {
  if (percent >= 10) return "gold";
  if (percent >= 5) return "silver";
  return "bronze";
}

function getUserRankTier(store, username) {
  const total = Math.max(0, Number(getTotalClickers(store)) || 0);
  const mine = Math.max(0, Math.floor(Number(store?.progress?.[username] || 0)));
  const percent = total > 0 ? (mine / total) * 100 : 0;
  return getRankTierByPercent(percent);
}

function getRankByUser(store) {
  const total = Math.max(0, Number(getTotalClickers(store)) || 0);
  const rankByUser = {};
  for (const username of Object.keys(store.users || {})) {
    const mine = Math.max(0, Math.floor(Number(store.progress?.[username] || 0)));
    const percent = total > 0 ? (mine / total) * 100 : 0;
    rankByUser[username] = getRankTierByPercent(percent);
  }
  return rankByUser;
}

function getPrivateThreadKey(a, b) {
  const x = String(a || "");
  const y = String(b || "");
  return x < y ? `${x}|${y}` : `${y}|${x}`;
}

function trimPrivateMessagesByThread(messages, threadKey, maxCount) {
  const safe = Array.isArray(messages) ? messages : [];
  const hitIndexes = [];
  for (let i = 0; i < safe.length; i += 1) {
    const entry = safe[i];
    if (getPrivateThreadKey(entry?.from, entry?.to) === threadKey) hitIndexes.push(i);
  }
  const overflow = Math.max(0, hitIndexes.length - maxCount);
  if (!overflow) return safe;
  const toRemove = new Set(hitIndexes.slice(0, overflow));
  return safe.filter((_, idx) => !toRemove.has(idx));
}

function getLastReadAt(store, username, partner) {
  const userReads = store?.privateChatReads?.[username];
  if (!userReads || typeof userReads !== "object") return 0;
  return Math.max(0, Number(userReads[partner] || 0));
}

function setLastReadAt(store, username, partner, at) {
  if (!store.privateChatReads || typeof store.privateChatReads !== "object") {
    store.privateChatReads = {};
  }
  if (!store.privateChatReads[username] || typeof store.privateChatReads[username] !== "object") {
    store.privateChatReads[username] = {};
  }
  const prev = Math.max(0, Number(store.privateChatReads[username][partner] || 0));
  store.privateChatReads[username][partner] = Math.max(prev, Math.max(0, Number(at || 0)));
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".html") return "text/html; charset=utf-8";
  if (ext === ".js") return "application/javascript; charset=utf-8";
  if (ext === ".css") return "text/css; charset=utf-8";
  if (ext === ".json") return "application/json; charset=utf-8";
  if (ext === ".ico") return "image/x-icon";
  return "application/octet-stream";
}

async function handleApi(req, res, pathname) {
  if (req.method === "POST" && pathname === "/api/auth/register") {
    const body = await parseBody(req);
    const username = sanitizeUsername(body.username);
    const password = body.password;
    const confirmPassword = body.confirmPassword;

    const usernameLengthMessage = getUsernameLengthMessage(username);
    if (usernameLengthMessage) {
      sendJSON(res, 400, { ok: false, message: usernameLengthMessage });
      return true;
    }

    const passwordLengthMessage = getPasswordLengthMessage(password);
    if (passwordLengthMessage) {
      sendJSON(res, 400, { ok: false, message: passwordLengthMessage });
      return true;
    }
    if (password !== confirmPassword) {
      sendJSON(res, 400, { ok: false, message: "Паролите не съвпадат." });
      return true;
    }

    const store = readStore();
    if (store.users[username]) {
      sendJSON(res, 409, { ok: false, message: "Това име вече е заето." });
      return true;
    }

    const salt = randomHex(16);
    const passwordHash = hashSha256Hex(`${salt}:${password}`);
    store.users[username] = { salt, passwordHash, version: 1 };
    store.progress[username] = Number(store.progress[username] || 0);
    writeStore(store);

    const token = createUserSession(username);
    setCookie(res, "clicker_session", token, SESSION_TTL_MS);
    sendJSON(res, 200, { ok: true, username });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/auth/login") {
    const body = await parseBody(req);
    const username = sanitizeUsername(body.username);
    const password = body.password;

    const usernameLengthMessage = getUsernameLengthMessage(username);
    if (usernameLengthMessage) {
      sendJSON(res, 400, { ok: false, message: usernameLengthMessage });
      return true;
    }

    const passwordLengthMessage = getPasswordLengthMessage(password);
    if (passwordLengthMessage) {
      sendJSON(res, 400, { ok: false, message: passwordLengthMessage });
      return true;
    }

    const store = readStore();
    const user = store.users[username];
    if (!user) {
      sendJSON(res, 404, { ok: false, message: "Няма такъв акаунт." });
      return true;
    }

    let passwordOk = false;
    if (user.passwordHash && user.salt) {
      const candidateHash = hashSha256Hex(`${user.salt}:${password}`);
      passwordOk = candidateHash === user.passwordHash;
    } else if (typeof user.password === "string") {
      passwordOk = user.password === password;
      if (passwordOk) {
        const salt = randomHex(16);
        const passwordHash = hashSha256Hex(`${salt}:${password}`);
        store.users[username] = { salt, passwordHash, version: 1 };
        writeStore(store);
      }
    }

    if (!passwordOk) {
      sendJSON(res, 401, { ok: false, message: "\u0413\u0440\u0435\u0448\u043d\u0430 \u043f\u0430\u0440\u043e\u043b\u0430." });
      return true;
    }

    const token = createUserSession(username);
    setCookie(res, "clicker_session", token, SESSION_TTL_MS);
    sendJSON(res, 200, { ok: true, username });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/auth/logout") {
    const session = getUserFromSession(req);
    if (session) userSessions.delete(session.token);
    clearCookie(res, "clicker_session");
    sendJSON(res, 200, { ok: true });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/auth/session") {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 200, { ok: false });
      return true;
    }
    sendJSON(res, 200, { ok: true, username: session.username });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/progress/me") {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }
    const store = readStore();
    sendJSON(res, 200, {
      ok: true,
      clickers: Number(store.progress[session.username] || 0),
      myRankTier: getUserRankTier(store, session.username),
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/stats/total-clickers") {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }
    const store = readStore();
    sendJSON(res, 200, {
      ok: true,
      totalClickers: getTotalClickers(store),
      myRankTier: getUserRankTier(store, session.username),
    });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/progress/add") {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const body = await parseBody(req);
    const amountRaw = Number(body.amount);
    if (!Number.isFinite(amountRaw)) {
      sendJSON(res, 400, { ok: false, message: "Invalid progress amount." });
      return true;
    }

    const amount = Math.floor(amountRaw);
    if (amount <= 0 || amount > PROGRESS_MAX_AMOUNT_PER_REQUEST) {
      logSuspiciousEvent(session.username, getClientIp(req), "invalid_progress_amount", String(amountRaw));
      sendJSON(res, 400, { ok: false, message: "Invalid progress amount." });
      return true;
    }

    const now = Date.now();
    const ip = getClientIp(req);
    const guard = getProgressGuard(session.username, ip);

    if (guard.lockUntil > now) {
      const retryAfter = Math.ceil((guard.lockUntil - now) / 1000);
      sendJSON(res, 429, { ok: false, message: `Too many requests. Try again in ${retryAfter}s.` });
      return true;
    }

    guard.timestamps = guard.timestamps.filter((t) => now - t < PROGRESS_RATE_WINDOW_MS);
    if (guard.timestamps.length >= PROGRESS_RATE_MAX_REQUESTS) {
      guard.strikes += 1;
      const lockMs = Math.min(PROGRESS_LOCK_MAX_MS, PROGRESS_LOCK_BASE_MS * guard.strikes);
      guard.lockUntil = now + lockMs;
      logSuspiciousEvent(session.username, ip, "progress_rate_limit", `${guard.timestamps.length} requests/${PROGRESS_RATE_WINDOW_MS}ms`);
      sendJSON(res, 429, { ok: false, message: "Too many progress updates. Slow down." });
      return true;
    }

    if (guard.lastAt > 0 && now - guard.lastAt < PROGRESS_MIN_INTERVAL_MS) {
      guard.strikes += 1;
      const lockMs = Math.min(PROGRESS_LOCK_MAX_MS, PROGRESS_LOCK_BASE_MS * guard.strikes);
      guard.lockUntil = now + lockMs;
      logSuspiciousEvent(session.username, ip, "progress_min_interval", `${now - guard.lastAt}ms`);
      sendJSON(res, 429, { ok: false, message: "Updates are too frequent. Slow down." });
      return true;
    }

    if (guard.lastAt > 0) {
      const elapsedMs = Math.max(1, now - guard.lastAt);
      const cps = amount * (1000 / elapsedMs);
      if (cps > PROGRESS_MAX_CPS) {
        guard.strikes += 1;
        const lockMs = Math.min(PROGRESS_LOCK_MAX_MS, PROGRESS_LOCK_BASE_MS * guard.strikes);
        guard.lockUntil = now + lockMs;
        logSuspiciousEvent(session.username, ip, "progress_cps_limit", `${cps.toFixed(2)} cps`);
        sendJSON(res, 429, { ok: false, message: "Progress speed is too high. Slow down." });
        return true;
      }
    }

    guard.progressSamples = (Array.isArray(guard.progressSamples) ? guard.progressSamples : [])
      .filter((entry) => now - Number(entry?.at || 0) <= PROGRESS_CONSTANT_TEMPO_WINDOW_MS + 5000);
    guard.progressSamples.push({ at: now, amount });
    if (isConstantTempoPattern(guard.progressSamples, now)) {
      guard.strikes += 1;
      const lockMs = Math.min(PROGRESS_LOCK_MAX_MS, PROGRESS_LOCK_BASE_MS * guard.strikes);
      guard.lockUntil = now + lockMs;
      logSuspiciousEvent(session.username, ip, "progress_constant_tempo", `${guard.progressSamples.length} samples/${PROGRESS_CONSTANT_TEMPO_WINDOW_MS}ms`);
      sendJSON(res, 429, { ok: false, message: "Constant tempo detected. Slow down." });
      return true;
    }

    guard.timestamps.push(now);
    guard.lastAt = now;
    if (guard.strikes > 0) guard.strikes -= 1;
    guard.lockUntil = 0;

    const store = readStore();
    const current = Number(store.progress[session.username] || 0);
    const next = Math.max(0, Math.floor(current + amount));
    store.progress[session.username] = next;
    writeStore(store);
    sendJSON(res, 200, {
      ok: true,
      clickers: next,
      totalClickers: getTotalClickers(store),
      myRankTier: getUserRankTier(store, session.username),
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/users/recipients") {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }
    const store = readStore();
    const recipients = Object.keys(store.users)
      .filter((name) => name !== session.username)
      .sort((a, b) => a.localeCompare(b));
    sendJSON(res, 200, { ok: true, recipients });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/transfers") {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }
    const body = await parseBody(req);
    const recipient = sanitizeUsername(body.recipient);
    const amount = Number(body.amount);

    if (!recipient) {
      sendJSON(res, 400, { ok: false, message: "Избери получател." });
      return true;
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      sendJSON(res, 400, { ok: false, message: "Въведи валидно количество." });
      return true;
    }

    const store = readStore();
    if (!store.users[recipient]) {
      sendJSON(res, 404, { ok: false, message: "Този получател вече не съществува." });
      return true;
    }

    const sender = session.username;
    if (recipient === sender) {
      sendJSON(res, 400, { ok: false, message: "Не можеш да пращаш към себе си." });
      return true;
    }

    const senderBalance = Number(store.progress[sender] || 0);
    if (amount > senderBalance) {
      sendJSON(res, 400, { ok: false, message: "Нямаш достатъчно clickers." });
      return true;
    }

    store.progress[sender] = senderBalance - amount;
    store.progress[recipient] = Number(store.progress[recipient] || 0) + amount;
    const transfers = Array.isArray(store.transfers) ? store.transfers : [];
    transfers.push({
      from: sender,
      to: recipient,
      amount,
      at: Date.now(),
    });
    if (transfers.length > TRANSFER_HISTORY_MAX) {
      transfers.splice(0, transfers.length - TRANSFER_HISTORY_MAX);
    }
    store.transfers = transfers;
    writeStore(store);

    sendJSON(res, 200, {
      ok: true,
      senderBalance: store.progress[sender],
      message: `Изпрати ${amount} clickers към ${recipient}.`,
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/transfers/history") {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const store = readStore();
    const history = Array.isArray(store.transfers) ? store.transfers : [];
    const totalClickers = getTotalClickers(store);
    const clickersByUser = {};
    for (const [username, value] of Object.entries(store.progress || {})) {
      clickersByUser[username] = Math.max(0, Math.floor(Number(value) || 0));
    }
    const rankByUser = getRankByUser(store);
    const transfers = history.slice().reverse();
    sendJSON(res, 200, {
      ok: true,
      transfers,
      clickersByUser,
      rankByUser,
      totalClickers,
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/chat/global") {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const store = readStore();
    const messages = Array.isArray(store.globalChat) ? store.globalChat : [];
    const totalClickers = getTotalClickers(store);
    const clickersByUser = {};
    for (const [username, value] of Object.entries(store.progress || {})) {
      clickersByUser[username] = Math.max(0, Math.floor(Number(value) || 0));
    }
    const rankByUser = getRankByUser(store);
    sendJSON(res, 200, { ok: true, messages, clickersByUser, rankByUser, totalClickers });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/chat/global") {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const body = await parseBody(req);
    const text = String(body.text || "").trim();
    if (!text) {
      sendJSON(res, 400, { ok: false, message: "Message is empty." });
      return true;
    }
    if (text.length > GLOBAL_CHAT_MAX_MESSAGE_LENGTH) {
      sendJSON(res, 400, { ok: false, message: `Message is too long (max ${GLOBAL_CHAT_MAX_MESSAGE_LENGTH} chars).` });
      return true;
    }

    const store = readStore();
    const messages = Array.isArray(store.globalChat) ? store.globalChat : [];
    messages.push({
      id: randomHex(10),
      username: session.username,
      text,
      at: Date.now(),
    });
    if (messages.length > GLOBAL_CHAT_MAX_MESSAGES) {
      messages.splice(0, messages.length - GLOBAL_CHAT_MAX_MESSAGES);
    }
    store.globalChat = messages;
    writeStore(store);

    sendJSON(res, 200, { ok: true });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/chat/private/threads") {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const store = readStore();
    const me = session.username;
    const allUsers = Object.keys(store.users || {})
      .filter((username) => username !== me)
      .sort((a, b) => a.localeCompare(b));
    const privateMessages = Array.isArray(store.privateMessages) ? store.privateMessages : [];
    const latestByUser = new Map();
    const unreadByUser = new Map();

    for (const entry of privateMessages) {
      const from = String(entry?.from || "");
      const to = String(entry?.to || "");
      if (from !== me && to !== me) continue;
      const partner = from === me ? to : from;
      if (!partner || !store.users[partner]) continue;
      const at = Number(entry?.at || 0);
      const prev = latestByUser.get(partner);
      if (!prev || at > prev.at) {
        latestByUser.set(partner, {
          at,
          text: String(entry?.text || ""),
          from,
        });
      }

      if (to === me && from && from !== me && store.users[from]) {
        const lastReadAt = getLastReadAt(store, me, from);
        if (at > lastReadAt) {
          unreadByUser.set(from, Number(unreadByUser.get(from) || 0) + 1);
        }
      }
    }

    const threads = allUsers
      .map((username) => {
        const latest = latestByUser.get(username);
        const unreadCount = Number(unreadByUser.get(username) || 0);
        return {
          username,
          lastAt: Number(latest?.at || 0),
          lastText: String(latest?.text || ""),
          lastFrom: String(latest?.from || ""),
          unreadCount,
        };
      })
      .sort((a, b) => {
        if (b.lastAt !== a.lastAt) return b.lastAt - a.lastAt;
        return a.username.localeCompare(b.username);
      });

    const unreadThreads = threads.filter((t) => Number(t.unreadCount || 0) > 0).length;

    sendJSON(res, 200, {
      ok: true,
      threads,
      rankByUser: getRankByUser(store),
      unreadThreads,
      hasUnread: unreadThreads > 0,
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/chat/private/unread-summary") {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const store = readStore();
    const me = session.username;
    const privateMessages = Array.isArray(store.privateMessages) ? store.privateMessages : [];
    const unreadByUser = {};

    for (const entry of privateMessages) {
      const from = String(entry?.from || "");
      const to = String(entry?.to || "");
      if (to !== me || !from || from === me || !store.users[from]) continue;
      const at = Number(entry?.at || 0);
      const lastReadAt = getLastReadAt(store, me, from);
      if (at > lastReadAt) {
        unreadByUser[from] = Number(unreadByUser[from] || 0) + 1;
      }
    }

    const unreadThreads = Object.values(unreadByUser).filter((count) => Number(count) > 0).length;
    sendJSON(res, 200, {
      ok: true,
      unreadByUser,
      unreadThreads,
      hasUnread: unreadThreads > 0,
    });
    return true;
  }

  if (req.method === "GET" && pathname.startsWith("/api/chat/private/")) {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const partner = sanitizeUsername(pathname.slice("/api/chat/private/".length));
    if (!partner) {
      sendJSON(res, 400, { ok: false, message: "Missing recipient." });
      return true;
    }

    const me = session.username;
    if (partner === me) {
      sendJSON(res, 400, { ok: false, message: "Cannot open self chat." });
      return true;
    }

    const store = readStore();
    if (!store.users[partner]) {
      sendJSON(res, 404, { ok: false, message: "User not found." });
      return true;
    }

    const threadKey = getPrivateThreadKey(me, partner);
    const messages = (Array.isArray(store.privateMessages) ? store.privateMessages : [])
      .filter((entry) => getPrivateThreadKey(entry?.from, entry?.to) === threadKey)
      .map((entry) => ({
        id: String(entry?.id || ""),
        from: String(entry?.from || ""),
        to: String(entry?.to || ""),
        text: String(entry?.text || ""),
        at: Number(entry?.at || 0),
      }));

    let maxInboundAt = 0;
    for (const message of messages) {
      if (message.to === me && message.from === partner) {
        if (message.at > maxInboundAt) maxInboundAt = message.at;
      }
    }
    if (maxInboundAt > 0) {
      setLastReadAt(store, me, partner, maxInboundAt);
      writeStore(store);
    }

    sendJSON(res, 200, {
      ok: true,
      partner,
      messages,
      rankByUser: getRankByUser(store),
    });
    return true;
  }

  if (req.method === "POST" && pathname.startsWith("/api/chat/private/")) {
    const session = getUserFromSession(req);
    if (!session) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const partner = sanitizeUsername(pathname.slice("/api/chat/private/".length));
    if (!partner) {
      sendJSON(res, 400, { ok: false, message: "Missing recipient." });
      return true;
    }

    const me = session.username;
    if (partner === me) {
      sendJSON(res, 400, { ok: false, message: "Cannot send to yourself." });
      return true;
    }

    const body = await parseBody(req);
    const text = String(body.text || "").trim();
    if (!text) {
      sendJSON(res, 400, { ok: false, message: "Message is empty." });
      return true;
    }
    if (text.length > PRIVATE_CHAT_MAX_MESSAGE_LENGTH) {
      sendJSON(res, 400, { ok: false, message: `Message is too long (max ${PRIVATE_CHAT_MAX_MESSAGE_LENGTH} chars).` });
      return true;
    }

    const store = readStore();
    if (!store.users[partner]) {
      sendJSON(res, 404, { ok: false, message: "User not found." });
      return true;
    }

    const threadKey = getPrivateThreadKey(me, partner);
    const nextMessages = Array.isArray(store.privateMessages) ? store.privateMessages.slice() : [];
    nextMessages.push({
      id: randomHex(10),
      from: me,
      to: partner,
      text,
      at: Date.now(),
    });
    store.privateMessages = trimPrivateMessagesByThread(nextMessages, threadKey, PRIVATE_CHAT_MAX_MESSAGES_PER_THREAD);
    writeStore(store);

    sendJSON(res, 200, { ok: true });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/admin/login") {
    const body = await parseBody(req);
    const password = String(body.password || "");
    if (!validPassword(password)) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }
    const now = Date.now();
    const store = readStore();
    if (Number(store.adminLock.lockUntil || 0) > now) {
      const remaining = Math.ceil((store.adminLock.lockUntil - now) / 1000);
      sendJSON(res, 429, { ok: false, message: `Too many attempts. Try again in ${remaining}s.` });
      return true;
    }

    const candidateHash = hashSha256Hex(`${ADMIN_PASSWORD_SALT}:${password}`);
    if (candidateHash !== ADMIN_PASSWORD_HASH) {
      const attempts = Number(store.adminLock.attempts || 0) + 1;
      if (attempts >= ADMIN_MAX_ATTEMPTS) {
        store.adminLock = { attempts: 0, lockUntil: now + ADMIN_LOCK_MS };
        writeStore(store);
        sendJSON(res, 401, { ok: false, message: "Unauthorized" });
        return true;
      }
      store.adminLock = { attempts, lockUntil: 0 };
      writeStore(store);
      sendJSON(res, 401, { ok: false, message: `Wrong password. Attempts left: ${ADMIN_MAX_ATTEMPTS - attempts}.` });
      return true;
    }

    store.adminLock = { attempts: 0, lockUntil: 0 };
    writeStore(store);
    const token = createAdminSession();
    setCookie(res, "clicker_admin_session", token, ADMIN_SESSION_TTL_MS);
    sendJSON(res, 200, { ok: true });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/admin/logout") {
    const token = isAdminSessionValid(req);
    if (token) adminSessions.delete(token);
    clearCookie(res, "clicker_admin_session");
    sendJSON(res, 200, { ok: true });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/admin/session") {
    sendJSON(res, 200, { ok: Boolean(isAdminSessionValid(req)) });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/admin/users") {
    if (!isAdminSessionValid(req)) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const store = readStore();
    const names = Object.keys(store.users).sort((a, b) => a.localeCompare(b));
    const users = names.map((username) => ({
      username,
      clickers: Number(store.progress[username] || 0),
    }));
    sendJSON(res, 200, { ok: true, users });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/admin/suspicious-events") {
    if (!isAdminSessionValid(req)) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const store = readStore();
    const suspiciousEvents = Array.isArray(store.suspiciousEvents) ? store.suspiciousEvents : [];
    sendJSON(res, 200, { ok: true, suspiciousEvents });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/admin/transfers") {
    if (!isAdminSessionValid(req)) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const store = readStore();
    const transfers = Array.isArray(store.transfers) ? store.transfers : [];
    sendJSON(res, 200, { ok: true, transfers: transfers.slice().reverse() });
    return true;
  }

  if (req.method === "PATCH" && pathname.startsWith("/api/admin/users/")) {
    if (!isAdminSessionValid(req)) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const username = sanitizeUsername(decodeURIComponent(pathname.split("/").pop() || ""));
    const body = await parseBody(req);
    const clickers = Math.max(0, Number(body.clickers || 0));
    if (!username) {
      sendJSON(res, 400, { ok: false, message: "Missing username" });
      return true;
    }

    const store = readStore();
    if (!store.users[username]) {
      sendJSON(res, 404, { ok: false, message: "User not found" });
      return true;
    }
    store.progress[username] = Math.floor(clickers);
    writeStore(store);
    sendJSON(res, 200, { ok: true });
    return true;
  }

  if (req.method === "DELETE" && pathname.startsWith("/api/admin/users/")) {
    if (!isAdminSessionValid(req)) {
      sendJSON(res, 401, { ok: false, message: "Unauthorized" });
      return true;
    }

    const username = sanitizeUsername(decodeURIComponent(pathname.split("/").pop() || ""));
    if (!username) {
      sendJSON(res, 400, { ok: false, message: "Missing username" });
      return true;
    }

    const store = readStore();
    if (!store.users[username]) {
      sendJSON(res, 404, { ok: false, message: "User not found" });
      return true;
    }
    delete store.users[username];
    delete store.progress[username];
    writeStore(store);

    for (const [token, sess] of userSessions.entries()) {
      if (sess && sess.username === username) {
        userSessions.delete(token);
      }
    }

    sendJSON(res, 200, { ok: true });
    return true;
  }

  return false;
}

function serveStatic(req, res, pathname) {
  let relativePath = "";
  if (pathname === "/") {
    relativePath = USER_APP_ENTRY;
  } else if (pathname === "/admin" || pathname === "/admin/") {
    relativePath = "admin/admin.html";
  } else if (pathname === "/user" || pathname === "/user/") {
    relativePath = USER_APP_ENTRY;
  } else {
    relativePath = STATIC_ROUTE_ALIASES[pathname] || pathname.slice(1);
  }

  let filePath = path.join(PUBLIC_DIR, relativePath);
  filePath = path.normalize(filePath);

  if (!filePath.startsWith(path.normalize(PUBLIC_DIR))) {
    sendJSON(res, 403, { ok: false, message: "Forbidden" });
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (relativePath !== USER_APP_ENTRY) {
        fs.readFile(path.join(PUBLIC_DIR, USER_APP_ENTRY), (fallbackErr, fallbackData) => {
          if (fallbackErr) {
            sendJSON(res, 404, { ok: false, message: "Not found" });
            return;
          }
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(fallbackData);
        });
        return;
      }
      sendJSON(res, 404, { ok: false, message: "Not found" });
      return;
    }
    res.writeHead(200, { "Content-Type": getMimeType(filePath) });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = parsed.pathname;

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (pathname.startsWith("/api/")) {
    if (isApiRateLimited(req)) {
      sendJSON(res, 429, { ok: false, message: "Too many requests. Slow down." });
      return;
    }
    const handled = await handleApi(req, res, pathname);
    if (!handled) sendJSON(res, 404, { ok: false, message: "Unknown API route" });
    return;
  }

  serveStatic(req, res, pathname);
});

async function startServer() {
  try {
    await initializeStore();
    if (process.env.NODE_ENV === "production") {
      const usingDefaultSalt = !process.env.ADMIN_PASSWORD_SALT;
      const usingDefaultHash = !process.env.ADMIN_PASSWORD_HASH;
      if (usingDefaultSalt || usingDefaultHash) {
        console.warn("WARNING: Default admin credentials hash/salt are active. Set ADMIN_PASSWORD_SALT and ADMIN_PASSWORD_HASH.");
      }
    }
    server.listen(PORT, HOST, () => {
      console.log(`Clicker server running on http://${HOST}:${PORT} (store=${STORE_DRIVER})`);
    });
  } catch (error) {
    console.error("Server startup failed:", error?.message || error);
    process.exit(1);
  }
}

startServer();










