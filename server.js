"use strict";
require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const fs = require("fs/promises");
const path = require("path");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || "";
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data", "admin.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const HAX_SECURITY_API_URL = String(process.env.HAX_SECURITY_API_URL || "https://haxreseller-production.up.railway.app").replace(/\\/+$/, "");
const HAX_SITE_PROXY_SECRET = process.env.HAX_SITE_PROXY_SECRET || "";
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "").split(",").map(v => v.trim()).filter(Boolean);

if (JWT_SECRET.length < 48) {
  console.error("JWT_SECRET must contain at least 48 random characters.");
  process.exit(1);
}

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      connectSrc: ["'self'", "https://haxreseller-production.up.railway.app"]
    }
  }
}));
if (!allowedOrigins.length) {
  console.error("ALLOWED_ORIGINS must contain the exact trusted front-end origin.");
  process.exit(1);
}
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origin is not allowed by CORS."));
  },
  methods: ["GET", "POST"],
  allowedHeaders: ["Content-Type", "Authorization"],
  maxAge: 600,
  optionsSuccessStatus: 204
}));
app.use(express.json({ limit: "12kb", strict: true }));

// Railway health probe must be independent of the central security bridge.
app.get("/health", (_req, res) => res.json({ ok: true, service: "HAX_PASSWORD" }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skip: req => req.path === "/health",
  message: { error: "طلبات كثيرة من هذا الاتصال. حاول بعد قليل." }
});
app.use("/api", apiLimiter);
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  next();
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 6,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "محاولات دخول كثيرة. حاول لاحقاً." }
});

const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "محاولات تغيير كثيرة. حاول لاحقاً." }
});

let writeQueue = Promise.resolve();

async function readAdmin() {
  return JSON.parse(await fs.readFile(DATA_FILE, "utf8"));
}
function withAdmin(operation) {
  const task = writeQueue.then(async () => {
    const admin = await readAdmin();
    const result = await operation(admin);
    const temp = DATA_FILE + "." + crypto.randomBytes(5).toString("hex") + ".tmp";
    await fs.writeFile(temp, JSON.stringify(admin, null, 2), { encoding: "utf8", mode: 0o600 });
    await fs.rename(temp, DATA_FILE);
    return result;
  });
  writeQueue = task.catch(() => {});
  return task;
}

function passwordIsStrong(password) {
  return typeof password === "string" &&
    password.length >= 14 && password.length <= 128 &&
    /[a-z]/.test(password) && /[A-Z]/.test(password) &&
    /[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password);
}
function issueToken(admin) {
  return jwt.sign(
    { sub: "admin", sessionVersion: admin.sessionVersion },
    JWT_SECRET,
    { algorithm: "HS256", expiresIn: "30m", issuer: "hax-password" }
  );
}
async function requireAdmin(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) return res.status(401).json({ error: "سجّل الدخول أولاً." });
    const payload = jwt.verify(token, JWT_SECRET, { issuer: "hax-password", algorithms: ["HS256"] });
    if (payload.sub !== "admin") return res.status(401).json({ error: "جلسة غير صالحة." });
    const admin = await readAdmin();
    if (payload.sessionVersion !== admin.sessionVersion) return res.status(401).json({ error: "تم إبطال هذه الجلسة. سجّل الدخول مجدداً." });
    req.admin = admin;
    next();
  } catch {
    return res.status(401).json({ error: "انتهت الجلسة أو لم تعد صالحة." });
  }
}


function adminClientIp(req) {
  const raw = String(req.ip || req.socket?.remoteAddress || "").trim();
  return raw.startsWith("::ffff:") ? raw.slice(7) : raw;
}

async function securityBackendCall(method, path, req, body) {
  if (HAX_SITE_PROXY_SECRET.length < 48) throw new Error("Security bridge is not configured.");
  const ip = adminClientIp(req);
  const headers = {
    "Accept": "application/json",
    "X-Hax-Proxy-Secret": HAX_SITE_PROXY_SECRET,
    "X-Hax-Client-IP": ip,
    "X-Hax-Site-Path": (path === "/api/private/security/report" ? "/api/private/security/report" : String(req.originalUrl || req.path || "/")).slice(0, 300),
    "X-Hax-Client-UA": String(req.get("user-agent") || "").slice(0, 240),
    "X-Hax-Visitor-ID": String(req.get("cookie") || "").match(/(?:^|;\s*)hax_site_visitor=([A-Za-z0-9_-]{16,128})/)?.[1] || ""
  };
  const platform = String(req.get("sec-ch-ua-platform") || "").slice(0, 60);
  const model = String(req.get("sec-ch-ua-model") || "").slice(0, 80);
  if (platform) headers["X-Hax-Client-Platform"] = platform;
  if (model) headers["X-Hax-Client-Model"] = model;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(HAX_SECURITY_API_URL + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store", signal: AbortSignal.timeout(8000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || ("Security API HTTP " + response.status));
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function detectAdminAttack(req) {
  const route = String(req.originalUrl || req.path || "/").slice(0, 1600);
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const searchable = (route + " " + JSON.stringify(body).slice(0, 5000)).toLowerCase();
  const ua = String(req.get("user-agent") || "");
  const indicators = [];
  let category = "";
  let severity = "info";
  const signatures = [
    ["command_injection", /(?:;|&&|\|\|)\s*(?:bash|sh|cmd|powershell|curl|wget|nc|netcat|python|perl|php)\b|(?:bash|sh)\s+-c|powershell\s+-enc|mkfifo|\/etc\/passwd|\/bin\/(?:bash|sh)/i],
    ["sql_injection", /union\s+(?:all\s+)?select|information_schema|sleep\s*\(|benchmark\s*\(|or\s+1\s*=\s*1|drop\s+table|insert\s+into/i],
    ["xss", /<\s*script|javascript\s*:|onerror\s*=|onload\s*=|<\s*svg|document\.cookie|alert\s*\(/i],
    ["path_traversal", /(?:\.\.\/|\.\.\\|%2e%2e(?:%2f|%5c)|%252e%252e)|\/etc\/passwd|\\windows\\win\.ini/i]
  ];
  for (const [name, pattern] of signatures) {
    if (pattern.test(searchable)) { category = name; severity = "critical"; indicators.push(name); }
  }
  if (!category && /(?:^|\/)\.(?:env|git|svn)|wp-login|wp-admin|xmlrpc\.php|phpmyadmin|adminer|actuator|server-status|vendor\/phpunit|cgi-bin|\.aws|\.ssh/i.test(route)) {
    category = "automated_scanner_probe"; severity = "high"; indicators.push("known_sensitive_path_probe");
  }
  const clientType = /(?:curl|wget|python-requests|go-http-client|node-fetch|sqlmap|nikto|nmap|masscan|zgrab|gobuster|dirbuster|ffuf|nuclei|wpscan|acunetix|nessus|metasploit|termux)/i.test(ua)
    ? "cli_or_automation" : "browser_or_unknown";
  if (!category && clientType === "cli_or_automation" && /\/api\/auth\/login/.test(route)) {
    category = "script_or_cli_access"; severity = "medium"; indicators.push("cli_automation_user_agent");
  }
  const code = String(body.code || body.key || "").replace(/\s/g, "");
  return category ? {
    category, severity, indicators, clientType,
    keySuffix: code ? code.replace(/[^A-Za-z0-9]/g, "").slice(-4).toUpperCase() : "",
    keyFingerprint: code ? require("crypto").createHash("sha256").update(code).digest("hex").slice(0, 20) : "",
    attemptedUsername: String(body.username || "").replace(/[<>\u0000-\u001f]/g, "").slice(0, 80)
  } : null;
}

async function reportAdminAttack(req, detection, statusCode) {
  const payload = {
    category: detection.category, severity: detection.severity,
    indicators: detection.indicators, clientType: detection.clientType,
    method: String(req.method || "GET"),
    route: String(req.originalUrl || req.path || "/").slice(0, 180),
    statusCode: Number(statusCode || 0),
    userAgent: String(req.get("user-agent") || "").slice(0, 240),
    platform: String(req.get("sec-ch-ua-platform") || "").slice(0, 60),
    deviceModel: String(req.get("sec-ch-ua-model") || "").slice(0, 80),
    origin: String(req.get("origin") || "").slice(0, 180),
    referrer: String(req.get("referer") || "").slice(0, 240),
    keySuffix: detection.keySuffix || "",
    keyFingerprint: detection.keyFingerprint || "",
    attemptedUsername: detection.attemptedUsername || ""
  };
  await securityBackendCall("POST", "/api/private/security/report", req, payload);
}

app.use(async (req, res, next) => {
  if (req.path === "/health" || req.path === "/health/") return next();
  try {
    const access = await securityBackendCall("GET", "/api/private/security/access", req);
    if (access.blocked || access.allowed === false) {
      res.setHeader("Cache-Control", "no-store");
      if (req.path.startsWith("/api/")) {
        return res.status(403).json({ error: "تم حظر الوصول إلى لوحة الإدارة بسبب نشاط أمني." });
      }
      return res.status(403).type("html").send("<!doctype html><html lang='ar' dir='rtl'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>HAX · Access blocked</title><body style='margin:0;background:#07080b;color:#fff;font:16px Arial;min-height:100vh;display:grid;place-items:center'><main style='max-width:560px;margin:24px;padding:32px;border:1px solid #7d1829;border-radius:18px;background:#111318;text-align:center'><h1 style='color:#ff475f'>تم حظر الوصول</h1><p>تم إيقاف هذا الاتصال بسبب نشاط أمني غير مسموح.</p><small style='color:#aaa'>HAX_NON_ROOT Security</small></main></body></html>");
    }
    let detection = detectAdminAttack(req);
    res.once("finish", () => {
      const failedLogin = req.path === "/api/auth/login" && res.statusCode >= 400;
      const event = failedLogin ? {
        category: "admin_login_failed", severity: "low", indicators: ["invalid_admin_credentials"],
        clientType: /(?:curl|wget|python-requests|go-http-client|sqlmap|nikto|nmap|termux)/i.test(String(req.get("user-agent") || "")) ? "cli_or_automation" : "browser_or_unknown",
        keySuffix: "", keyFingerprint: "",
        attemptedUsername: String(req.body?.username || "").replace(/[<>\u0000-\u001f]/g, "").slice(0, 80)
      } : detection;
      if (event) reportAdminAttack(req, event, res.statusCode).catch(error => {
        console.warn("[HAX_ADMIN_SECURITY] " + error.message);
      });
    });
    next();
  } catch (error) {
    if (error.status === 403) {
      res.setHeader("Cache-Control", "no-store");
      if (req.path.startsWith("/api/")) {
        return res.status(403).json({ error: "تم حظر الوصول إلى لوحة الإدارة بسبب نشاط أمني." });
      }
      return res.status(403).type("html").send("<!doctype html><html lang='ar' dir='rtl'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>HAX · Access blocked</title><body style='margin:0;background:#07080b;color:#fff;font:16px Arial;min-height:100vh;display:grid;place-items:center'><main style='max-width:560px;margin:24px;padding:32px;border:1px solid #7d1829;border-radius:18px;background:#111318;text-align:center'><h1 style='color:#ff475f'>تم حظر الوصول</h1><p>تم إيقاف هذا الاتصال بسبب نشاط أمني غير مسموح.</p><small style='color:#aaa'>HAX_NON_ROOT Security</small></main></body></html>");
    }
    console.warn("[HAX_ADMIN_SECURITY_GATE] " + error.message);
    return res.status(503).type("text/plain").send("HAX security service temporarily unavailable.");
  }
});



app.post("/api/auth/login", loginLimiter, async (req, res) => {
  const username = String(req.body?.username || "");
  const password = String(req.body?.password || "");
  try {
    const admin = await readAdmin();
    const passwordMatch = await bcrypt.compare(password, admin.passwordHash);
    if (username !== admin.username || !passwordMatch) {
      return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة." });
    }
    return res.json({ token: issueToken(admin), expiresIn: 1800 });
  } catch (error) {
    console.error("Login error:", error.message);
    return res.status(500).json({ error: "تعذر إكمال تسجيل الدخول." });
  }
});


app.get("/api/security/attacks", requireAdmin, async (req, res) => {
  try {
    const data = await securityBackendCall("GET", "/api/private/security/attacks", req);
    res.json(data);
  } catch (error) {
    res.status(503).json({ error: "تعذر تحميل سجل الهجمات: " + error.message });
  }
});

app.get("/api/security/bans", requireAdmin, async (req, res) => {
  try {
    const data = await securityBackendCall("GET", "/api/private/security/bans", req);
    res.json(data);
  } catch (error) {
    res.status(503).json({ error: "تعذر تحميل قائمة الحظر: " + error.message });
  }
});

app.post("/api/security/ban", requireAdmin, async (req, res) => {
  try {
    const ip = String(req.body?.ip || "").trim();
    const reason = String(req.body?.reason || "حظر من لوحة الإدارة").slice(0, 180);
    const data = await securityBackendCall("POST", "/api/private/security/ban", req, { ip, reason });
    res.json(data);
  } catch (error) {
    res.status(error.status || 503).json({ error: error.message });
  }
});

app.delete("/api/security/bans/:id", requireAdmin, async (req, res) => {
  try {
    const data = await securityBackendCall("DELETE", "/api/private/security/bans/" + encodeURIComponent(req.params.id), req);
    res.json(data);
  } catch (error) {
    res.status(error.status || 503).json({ error: error.message });
  }
});

app.get("/api/security/status", requireAdmin, async (req, res) => {
  res.json({
    username: req.admin.username,
    lastChangedAt: req.admin.lastChangedAt || null,
    sessionPolicy: "All previous sessions are invalidated after a password change."
  });
});

app.post("/api/password/change", passwordChangeLimiter, requireAdmin, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword || "");
  const newPassword = String(req.body?.newPassword || "");
  if (!passwordIsStrong(newPassword)) {
    return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تحتوي على 14 حرفاً على الأقل، وحروف كبيرة وصغيرة ورقماً ورمزاً." });
  }
  if (currentPassword === newPassword) return res.status(400).json({ error: "اختر كلمة مرور مختلفة عن الحالية." });

  try {
    const newHash = await bcrypt.hash(newPassword, 12);
    const result = await withAdmin(async admin => {
      const valid = await bcrypt.compare(currentPassword, admin.passwordHash);
      if (!valid) return { error: "كلمة المرور الحالية غير صحيحة." };
      admin.passwordHash = newHash;
      admin.sessionVersion += 1;
      admin.lastChangedAt = new Date().toISOString();
      return { changed: true, token: issueToken(admin), lastChangedAt: admin.lastChangedAt };
    });
    if (result.error) return res.status(401).json({ error: result.error });
    return res.json({ ok: true, token: result.token, lastChangedAt: result.lastChangedAt, message: "تم تغيير كلمة المرور وإبطال الجلسات السابقة." });
  } catch (error) {
    console.error("Password change error:", error.message);
    return res.status(500).json({ error: "تعذر تحديث كلمة المرور." });
  }
});

app.use((req, res, next) => {
  if (/\\.(?:html|js|css)$/i.test(req.path)) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }
  next();
});
app.use(express.static(PUBLIC_DIR, { extensions: ["html"] }));
app.use((error, _req, res, _next) => {
  if (res.headersSent) return;
  if (error.type === "entity.parse.failed") return res.status(400).json({ error: "صيغة البيانات غير صالحة." });
  if (error.type === "entity.too.large") return res.status(413).json({ error: "حجم الطلب أكبر من المسموح." });
  const status = error.message === "Origin is not allowed by CORS." ? 403 : 500;
  if (status === 500) console.error("Unhandled request error:", error.message);
  res.status(status).json({ error: status === 403 ? "هذا النطاق غير مسموح." : "حدث خطأ داخلي." });
});

async function start() {
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  try {
    await fs.access(DATA_FILE);
    console.log("Existing administrator record loaded.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const username = process.env.BOOTSTRAP_ADMIN_USERNAME || "";
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || "";
    if (!username || !password || password.length < 14) {
      console.error("First start requires BOOTSTRAP_ADMIN_USERNAME and BOOTSTRAP_ADMIN_PASSWORD (14+ characters).");
      process.exit(1);
    }
    const passwordHash = await bcrypt.hash(password, 12);
    await fs.writeFile(DATA_FILE, JSON.stringify({
      username, passwordHash, sessionVersion: 1, lastChangedAt: null,
      createdAt: new Date().toISOString()
    }, null, 2), { encoding: "utf8", mode: 0o600 });
  }
  app.listen(PORT, "0.0.0.0", () => console.log("HAX_PASSWORD listening on port " + PORT));
}
start().catch(error => { console.error("Startup failed:", error); process.exit(1); });
