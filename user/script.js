const authView = document.getElementById("authView");
const appView = document.getElementById("appView");
const loginTab = document.getElementById("loginTab");
const registerTab = document.getElementById("registerTab");
const authForm = document.getElementById("authForm");
const usernameInput = document.getElementById("usernameInput");
const passwordInput = document.getElementById("passwordInput");
const confirmPasswordLabel = document.getElementById("confirmPasswordLabel");
const confirmPasswordInput = document.getElementById("confirmPasswordInput");
const submitAuth = document.getElementById("submitAuth");
const authMessage = document.getElementById("authMessage");
const currentUserName = document.getElementById("currentUserName");
const logoutButton = document.getElementById("logoutButton");
const chatHubButton = document.getElementById("chatHubButton");
const chatHubUnreadDot = document.getElementById("chatHubUnreadDot");
const userMenuButton = document.getElementById("userMenuButton");
const userMenuDropdown = document.getElementById("userMenuDropdown");
const transferPageButton = document.getElementById("transferPageButton");
const wheel = document.getElementById("wheel");
const clickerValue = document.getElementById("clickerValue");
const totalClickersValue = document.getElementById("totalClickersValue");
const ownershipShareText = document.getElementById("ownershipShareText");
const ownershipBadge = document.getElementById("ownershipBadge");
const wheelRankBadge = document.getElementById("wheelRankBadge");

let authMode = "login";
let currentUser = null;
const AUTH_USERNAME_MIN = 3;
const AUTH_USERNAME_MAX = 12;
const AUTH_PASSWORD_MIN = 4;
const AUTH_PASSWORD_MAX = 64;
const MAX_ANGULAR_SPEED_RAD_PER_MS = 0.02;

authForm.noValidate = true;
const termsConsentLabel = document.createElement("label");
const termsConsentInput = document.createElement("input");
const termsConsentText = document.createElement("span");
const helpPageButton = document.createElement("button");

termsConsentLabel.id = "termsConsentLabel";
termsConsentLabel.className = "terms-consent hidden";
termsConsentInput.id = "termsConsentInput";
termsConsentInput.className = "terms-consent-check";
termsConsentInput.type = "checkbox";
termsConsentInput.required = false;
termsConsentText.className = "terms-consent-text";
termsConsentText.innerHTML = "\u0421\u044a\u0433\u043b\u0430\u0441\u0435\u043d \u0441\u044a\u043c \u0441 <a href=\"terms.html\" target=\"_blank\" rel=\"noopener\">\u043e\u0431\u0449\u0438\u0442\u0435 \u0443\u0441\u043b\u043e\u0432\u0438\u044f</a>.";
termsConsentLabel.append(termsConsentInput, termsConsentText);
authForm.insertBefore(termsConsentLabel, submitAuth);
helpPageButton.id = "helpPageButton";
helpPageButton.className = "user-menu-item";
helpPageButton.type = "button";
helpPageButton.setAttribute("role", "menuitem");
helpPageButton.textContent = "\u0418\u043d\u0444\u043e\u0440\u043c\u0430\u0446\u0438\u044f";
userMenuDropdown.insertBefore(helpPageButton, logoutButton);

let isDragging = false;
let angle = 0;
let lastPointerAngle = 0;
let lastTime = 0;
let velocity = 0;
let inertiaId = null;
let clickCount = 0;

const tickAngle = Math.PI / 12;
const DIFFICULTY_THRESHOLDS = [
  100000000,
  200000000,
  400000000,
  800000000,
  1600000000,
  3200000000,
  6400000000,
  12800000000,
  25600000000,
  51200000000,
  102400000000,
];
let tickAccumulator = 0;
let audioCtx = null;

let pendingProgressDelta = 0;
let progressFlushTimer = null;
let totalSyncTimer = null;
let currentTotalClickers = 0;
let currentRankTier = "bronze";
let rewardTickBuffer = 0;

async function apiRequest(path, options = {}) {
  try {
    const response = await fetch(path, {
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
      },
      ...options,
    });

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      throw new Error("non-json");
    }

    const data = await response.json();
    return { ok: response.ok, status: response.status, data };
  } catch {
    return null;
  }
}

function formatNumberWithSpaces(value) {
  const safe = Math.max(0, Math.floor(Number(value) || 0));
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

function closeUserMenu() {
  userMenuDropdown.classList.add("hidden");
  userMenuButton.setAttribute("aria-expanded", "false");
}

function setChatHubUnreadDot(visible) {
  if (!chatHubUnreadDot) return;
  chatHubUnreadDot.classList.toggle("hidden", !visible);
}

function normalizeAuthMessage(message) {
  const value = String(message || "").trim();
  if (!value) return value;

  if (value === "Р“СЂРµС€РЅР° РїР°СЂРѕР»Р°." || value === "Р вЂњРЎР‚Р ВµРЎв‚¬Р Р…Р В° Р С—Р В°РЎР‚Р С•Р В»Р В°.") {
    return "\u0413\u0440\u0435\u0448\u043d\u0430 \u043f\u0430\u0440\u043e\u043b\u0430.";
  }

  return value;
}

function updateOwnershipShareText() {
  if (!ownershipShareText) return;
  const total = Math.max(0, Number(currentTotalClickers) || 0);
  const mine = Math.max(0, Number(clickCount) || 0);
  const percent = total > 0 ? (mine / total) * 100 : 0;
  const formattedPercent = new Intl.NumberFormat("bg-BG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(percent);
  ownershipShareText.textContent = `Притежавам ${formattedPercent}% от тотала`;
  updateRankBadge(currentRankTier);
}

function applyRankClass(node, tier) {
  if (!node) return;
  node.classList.remove("rank-badge--gold", "rank-badge--silver", "rank-badge--bronze");
  node.classList.add(`rank-badge--${tier}`);
}

function updateRankBadge(tier) {
  applyRankClass(ownershipBadge, tier);
  applyRankClass(wheelRankBadge, tier);
}

function getDifficultyLevel() {
  let level = 0;
  for (const threshold of DIFFICULTY_THRESHOLDS) {
    if (currentTotalClickers >= threshold) {
      level += 1;
      continue;
    }
    break;
  }
  return level;
}

function getRewardDivisor() {
  return 1 + getDifficultyLevel();
}

function updateAuthMode(nextMode) {
  authMode = nextMode;
  const isRegister = authMode === "register";

  loginTab.classList.toggle("active", !isRegister);
  registerTab.classList.toggle("active", isRegister);
  loginTab.setAttribute("aria-selected", String(!isRegister));
  registerTab.setAttribute("aria-selected", String(isRegister));
  submitAuth.textContent = isRegister ? "Създай акаунт" : "Вход";

  confirmPasswordLabel.classList.toggle("hidden", !isRegister);
  confirmPasswordInput.classList.toggle("hidden", !isRegister);
  confirmPasswordInput.required = isRegister;
  termsConsentLabel.classList.toggle("hidden", !isRegister);
  termsConsentInput.required = isRegister;
  if (!isRegister) confirmPasswordInput.value = "";
  if (!isRegister) termsConsentInput.checked = false;

  authMessage.textContent = "";
}

function showAuth(message = "") {
  appView.classList.add("hidden");
  authView.classList.remove("hidden");
  updateAuthMode("login");
  authMessage.textContent = message;
  passwordInput.value = "";
  confirmPasswordInput.value = "";
}

function forceLogoutFromUnauthorized(message = "Session expired. Please log in again.") {
  stopInertia();
  stopTotalSync();
  pendingProgressDelta = 0;
  rewardTickBuffer = 0;
  currentUser = null;
  currentRankTier = "bronze";
  setChatHubUnreadDot(false);
  showAuth(message);
}

async function showApp(username) {
  currentUser = username;
  currentUserName.textContent = username;
  authView.classList.add("hidden");
  appView.classList.remove("hidden");

  const progressData = await readCurrentProgress();
  clickCount = progressData.clickers;
  currentRankTier = progressData.myRankTier || "bronze";
  clickerValue.textContent = formatNumberWithSpaces(clickCount);
  updateOwnershipShareText();
  await Promise.all([syncTotalClickers(), syncChatUnreadSummary()]);
  startTotalSync();
}

async function readCurrentProgress() {
  if (!currentUser) return { clickers: 0, myRankTier: "bronze" };

  const progress = await apiRequest("/api/progress/me");
  if (progress && progress.ok && progress.data?.ok) {
    return {
      clickers: Number(progress.data.clickers || 0),
      myRankTier: String(progress.data.myRankTier || "bronze"),
    };
  }
  if (progress && progress.status === 401) {
    forceLogoutFromUnauthorized();
  }

  return { clickers: 0, myRankTier: "bronze" };
}

function queueProgressFlush(delta) {
  pendingProgressDelta += delta;
  if (progressFlushTimer) return;
  progressFlushTimer = window.setTimeout(flushProgress, 500);
}

async function flushProgress() {
  progressFlushTimer = null;
  if (!currentUser) {
    pendingProgressDelta = 0;
    return;
  }

  const delta = pendingProgressDelta;
  pendingProgressDelta = 0;
  if (!delta) return;

  const apiResult = await apiRequest("/api/progress/add", {
    method: "POST",
    body: JSON.stringify({ amount: delta }),
  });

  if (apiResult && apiResult.ok && apiResult.data?.ok) {
    clickCount = Number(apiResult.data.clickers || 0);
    currentRankTier = String(apiResult.data.myRankTier || currentRankTier || "bronze");
    clickerValue.textContent = formatNumberWithSpaces(clickCount);
    if (typeof apiResult.data.totalClickers === "number") {
      currentTotalClickers = Math.max(0, Math.floor(Number(apiResult.data.totalClickers) || 0));
      totalClickersValue.textContent = formatNumberWithSpaces(currentTotalClickers);
      updateOwnershipShareText();
    } else {
      await syncTotalClickers();
    }
    return;
  }

  if (apiResult && apiResult.status === 401) {
    forceLogoutFromUnauthorized();
    return;
  }

  pendingProgressDelta += delta;
  if (!progressFlushTimer) {
    progressFlushTimer = window.setTimeout(flushProgress, 1000);
  }
}

async function syncTotalClickers() {
  const remote = await apiRequest("/api/stats/total-clickers");
  if (remote && remote.status === 401) {
    forceLogoutFromUnauthorized();
    return;
  }
  if (!remote || !remote.ok || !remote.data?.ok) return;
  currentTotalClickers = Math.max(0, Math.floor(Number(remote.data.totalClickers) || 0));
  currentRankTier = String(remote.data.myRankTier || currentRankTier || "bronze");
  totalClickersValue.textContent = formatNumberWithSpaces(currentTotalClickers);
  updateOwnershipShareText();
}

async function syncChatUnreadSummary() {
  if (!currentUser) {
    setChatHubUnreadDot(false);
    return;
  }
  const remote = await apiRequest("/api/chat/private/unread-summary");
  if (remote && remote.status === 401) {
    forceLogoutFromUnauthorized();
    return;
  }
  if (!remote || !remote.ok || !remote.data?.ok) return;
  setChatHubUnreadDot(Boolean(remote.data.hasUnread));
}

function startTotalSync() {
  if (totalSyncTimer) window.clearInterval(totalSyncTimer);
  totalSyncTimer = window.setInterval(() => {
    syncTotalClickers();
    syncChatUnreadSummary();
  }, 3000);
}

function stopTotalSync() {
  if (!totalSyncTimer) return;
  window.clearInterval(totalSyncTimer);
  totalSyncTimer = null;
}

async function syncCurrentUserProgress() {
  if (!currentUser) return;
  const progressData = await readCurrentProgress();
  clickCount = progressData.clickers;
  currentRankTier = progressData.myRankTier || currentRankTier || "bronze";
  clickerValue.textContent = formatNumberWithSpaces(clickCount);
  updateOwnershipShareText();
  syncTotalClickers();
}

async function registerUser(username, password, confirmPassword) {
  const remote = await apiRequest("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ username, password, confirmPassword }),
  });

  if (remote) {
    if (!remote.ok) {
      return {
        ok: false,
        message: normalizeAuthMessage(remote.data?.message) || "\u0413\u0440\u0435\u0448\u043a\u0430 \u043f\u0440\u0438 \u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0430\u0446\u0438\u044f.",
      };
    }
    return { ok: true };
  }

  return { ok: false, message: "Server unavailable. Start the backend and try again." };
}

async function loginUser(username, password) {
  const remote = await apiRequest("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });

  if (remote) {
    if (!remote.ok) {
      return {
        ok: false,
        message: normalizeAuthMessage(remote.data?.message) || "\u0413\u0440\u0435\u0448\u043a\u0430 \u043f\u0440\u0438 \u0432\u0445\u043e\u0434.",
      };
    }
    return { ok: true };
  }

  return { ok: false, message: "Server unavailable. Start the backend and try again." };
}

async function logoutUser() {
  await flushProgress();
  await apiRequest("/api/auth/logout", { method: "POST" });
}

async function restoreSession() {
  const remote = await apiRequest("/api/auth/session");
  if (remote && remote.ok && remote.data?.ok && remote.data.username) {
    await showApp(remote.data.username);
    return;
  }

  if (remote === null) {
    showAuth("Server unavailable. Start the backend.");
    return;
  }

  showAuth();
}

function ensureAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume();
  }
}

function clickSound() {
  if (!audioCtx) return;

  const duration = 0.018;
  const sampleRate = audioCtx.sampleRate;
  const buffer = audioCtx.createBuffer(1, Math.floor(sampleRate * duration), sampleRate);
  const data = buffer.getChannelData(0);

  for (let i = 0; i < data.length; i += 1) {
    const t = i / data.length;
    const envelope = Math.exp(-t * 20);
    data[i] = (Math.random() * 2 - 1) * envelope;
  }

  const source = audioCtx.createBufferSource();
  source.buffer = buffer;

  const filter = audioCtx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 2800;
  filter.Q.value = 0.6;

  const gain = audioCtx.createGain();
  gain.gain.value = 0.18;

  source.connect(filter);
  filter.connect(gain);
  gain.connect(audioCtx.destination);
  source.start();
}

function emitTicks(delta) {
  tickAccumulator += delta;
  const step = tickAccumulator > 0 ? 1 : -1;

  while (Math.abs(tickAccumulator) >= tickAngle) {
    clickSound();
    rewardTickBuffer += 1;
    const divisor = getRewardDivisor();
    if (rewardTickBuffer >= divisor) {
      const reward = Math.floor(rewardTickBuffer / divisor);
      rewardTickBuffer %= divisor;
      clickCount += reward;
      clickerValue.textContent = formatNumberWithSpaces(clickCount);
      queueProgressFlush(reward);
    }
    tickAccumulator -= step * tickAngle;
  }
}

function applyAngle(nextAngle) {
  const prev = angle;
  angle = nextAngle;
  wheel.style.transform = `rotate(${angle}rad)`;
  emitTicks(angle - prev);
}

function getPointerAngle(event) {
  const rect = wheel.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = event.clientX - cx;
  const dy = event.clientY - cy;
  return Math.atan2(dy, dx);
}

function normalizeDelta(delta) {
  if (delta > Math.PI) return delta - Math.PI * 2;
  if (delta < -Math.PI) return delta + Math.PI * 2;
  return delta;
}

function clampAngularDelta(delta, dtMs) {
  const maxDelta = MAX_ANGULAR_SPEED_RAD_PER_MS * Math.max(1, dtMs);
  if (delta > maxDelta) return maxDelta;
  if (delta < -maxDelta) return -maxDelta;
  return delta;
}

function stopInertia() {
  if (inertiaId) {
    cancelAnimationFrame(inertiaId);
    inertiaId = null;
  }
}

function startInertia() {
  stopInertia();
  const friction = 0.92;
  let lastFrame = performance.now();

  function step(now) {
    const dt = Math.max(1, now - lastFrame);
    lastFrame = now;

    const cappedVelocity = Math.max(-MAX_ANGULAR_SPEED_RAD_PER_MS, Math.min(MAX_ANGULAR_SPEED_RAD_PER_MS, velocity));
    const nextAngle = angle + cappedVelocity * dt;
    velocity *= Math.pow(friction, dt / 16);
    applyAngle(nextAngle);

    if (Math.abs(velocity) > 0.0004) {
      inertiaId = requestAnimationFrame(step);
    } else {
      inertiaId = null;
      velocity = 0;
    }
  }

  inertiaId = requestAnimationFrame(step);
}

loginTab.addEventListener("click", () => updateAuthMode("login"));
registerTab.addEventListener("click", () => updateAuthMode("register"));

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const username = usernameInput.value.trim();
  const password = passwordInput.value;
  const confirmPassword = confirmPasswordInput.value;
  if (username.length < AUTH_USERNAME_MIN) {
    authMessage.textContent = `\u041f\u043e\u0442\u0440\u0435\u0431\u0438\u0442\u0435\u043b\u0441\u043a\u043e\u0442\u043e \u0438\u043c\u0435 \u0442\u0440\u044f\u0431\u0432\u0430 \u0434\u0430 \u0435 \u043c\u0438\u043d\u0438\u043c\u0443\u043c ${AUTH_USERNAME_MIN} \u0441\u0438\u043c\u0432\u043e\u043b\u0430.`;
    return;
  }

  if (username.length > AUTH_USERNAME_MAX) {
    authMessage.textContent = `\u041f\u043e\u043f\u044a\u043b\u043d\u0438 \u043c\u0430\u043a\u0441\u0438\u043c\u0443\u043c ${AUTH_USERNAME_MAX} \u0441\u0438\u043c\u0432\u043e\u043b\u0430 \u0437\u0430 \u043f\u043e\u0442\u0440\u0435\u0431\u0438\u0442\u0435\u043b\u0441\u043a\u043e \u0438\u043c\u0435.`;
    return;
  }

  if (password.length < AUTH_PASSWORD_MIN) {
    authMessage.textContent = `\u041f\u0430\u0440\u043e\u043b\u0430\u0442\u0430 \u0442\u0440\u044f\u0431\u0432\u0430 \u0434\u0430 \u0435 \u043c\u0438\u043d\u0438\u043c\u0443\u043c ${AUTH_PASSWORD_MIN} \u0441\u0438\u043c\u0432\u043e\u043b\u0430.`;
    return;
  }

  if (password.length > AUTH_PASSWORD_MAX) {
    authMessage.textContent = `\u041f\u0430\u0440\u043e\u043b\u0430\u0442\u0430 \u043c\u043e\u0436\u0435 \u0434\u0430 \u0435 \u043d\u0430\u0439-\u043c\u043d\u043e\u0433\u043e ${AUTH_PASSWORD_MAX} \u0441\u0438\u043c\u0432\u043e\u043b\u0430.`;
    return;
  }

  if (authMode === "register" && !termsConsentInput.checked) {
    authMessage.textContent = "\u0422\u0440\u044f\u0431\u0432\u0430 \u0434\u0430 \u043f\u0440\u0438\u0435\u043c\u0435\u0448 \u043e\u0431\u0449\u0438\u0442\u0435 \u0443\u0441\u043b\u043e\u0432\u0438\u044f.";
    return;
  }


  if (authMode === "register" && password !== confirmPassword) {
    authMessage.textContent = "Паролите не съвпадат.";
    return;
  }

  submitAuth.disabled = true;
  try {
    if (authMode === "register") {
      const result = await registerUser(username, password, confirmPassword);
      if (!result.ok) {
        authMessage.textContent = result.message;
        return;
      }
      await showApp(username);
      return;
    }

    const result = await loginUser(username, password);
    if (!result.ok) {
      authMessage.textContent = result.message;
      return;
    }

    await showApp(username);
  } finally {
    submitAuth.disabled = false;
  }
});

logoutButton.addEventListener("click", async () => {
  closeUserMenu();
  stopInertia();
  await logoutUser();
  stopTotalSync();
  currentUser = null;
  currentRankTier = "bronze";
  setChatHubUnreadDot(false);
  showAuth("Излезе успешно.");
});

chatHubButton?.addEventListener("click", () => {
  closeUserMenu();
  window.location.href = "chat.html";
});

helpPageButton.addEventListener("click", () => {
  closeUserMenu();
  window.location.href = "how-it-works.html";
});

userMenuButton.addEventListener("click", () => {
  const isHidden = userMenuDropdown.classList.contains("hidden");
  if (isHidden) {
    userMenuDropdown.classList.remove("hidden");
    userMenuButton.setAttribute("aria-expanded", "true");
    return;
  }
  closeUserMenu();
});

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  if (event.target.closest(".user-menu")) return;
  closeUserMenu();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeUserMenu();
  }
});

transferPageButton.addEventListener("click", () => {
  if (!currentUser) return;
  window.location.href = "transfer.html";
});

wheel.addEventListener("pointerdown", (event) => {
  if (!currentUser) return;
  ensureAudio();
  stopInertia();
  wheel.setPointerCapture(event.pointerId);
  wheel.classList.add("is-dragging");
  isDragging = true;
  lastPointerAngle = getPointerAngle(event);
  lastTime = performance.now();
});

wheel.addEventListener("pointermove", (event) => {
  if (!isDragging || !currentUser) return;

  const now = performance.now();
  const currentAngle = getPointerAngle(event);
  const rawDelta = normalizeDelta(currentAngle - lastPointerAngle);
  lastPointerAngle = currentAngle;

  const dt = Math.max(1, now - lastTime);
  lastTime = now;
  const delta = clampAngularDelta(rawDelta, dt);

  applyAngle(angle + delta);
  velocity = delta / dt;
});

function finishDrag(event) {
  if (!isDragging) return;
  isDragging = false;
  wheel.releasePointerCapture(event.pointerId);
  wheel.classList.remove("is-dragging");

  if (Math.abs(velocity) > 0.0006) {
    startInertia();
  }
}

wheel.addEventListener("pointerup", finishDrag);
wheel.addEventListener("pointercancel", finishDrag);

window.addEventListener("focus", () => {
  syncCurrentUserProgress();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) syncCurrentUserProgress();
});

updateAuthMode("login");
applyAngle(0);
restoreSession();













