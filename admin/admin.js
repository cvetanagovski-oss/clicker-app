const adminLogin = document.getElementById("adminLogin");
const adminPanel = document.getElementById("adminPanel");
const adminLoginForm = document.getElementById("adminLoginForm");
const adminPassword = document.getElementById("adminPassword");
const adminLoginMessage = document.getElementById("adminLoginMessage");
const adminLoginSubmit = adminLoginForm.querySelector("button[type=\"submit\"]");
const adminLogout = document.getElementById("adminLogout");
const refreshData = document.getElementById("refreshData");
const usersTableBody = document.getElementById("usersTableBody");
const suspiciousEventsBody = document.getElementById("suspiciousEventsBody");
const adminTransfersList = document.getElementById("adminTransfersList");

const RANK_BADGE_CLASS_BY_TIER = {
  bronze: "rank-badge--bronze",
  silver: "rank-badge--silver",
  gold: "rank-badge--gold",
};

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
    if (!contentType.includes("application/json")) return null;
    const data = await response.json();
    return { ok: response.ok, status: response.status, data };
  } catch {
    return null;
  }
}

function showLogin(message = "") {
  adminPanel.classList.add("hidden");
  adminLogin.classList.remove("hidden");
  adminLoginMessage.textContent = message;
  adminPassword.value = "";
}

function showPanel() {
  adminLogin.classList.add("hidden");
  adminPanel.classList.remove("hidden");
  renderAll();
}

async function listUsers() {
  const remote = await apiRequest("/api/admin/users");
  if (!remote) {
    showLogin("Server unavailable. Start the backend.");
    return [];
  }

  if (remote.ok && remote.data?.ok && Array.isArray(remote.data.users)) {
    return remote.data.users;
  }

  if (remote.status === 401) {
    showLogin("Session expired. Please log in again.");
    return [];
  }

  return [];
}

async function updateUserProgress(username, clickers) {
  const remote = await apiRequest(`/api/admin/users/${encodeURIComponent(username)}`, {
    method: "PATCH",
    body: JSON.stringify({ clickers }),
  });
  return Boolean(remote && remote.ok);
}

async function deleteUser(username) {
  const remote = await apiRequest(`/api/admin/users/${encodeURIComponent(username)}`, {
    method: "DELETE",
  });
  return Boolean(remote && remote.ok);
}

async function listSuspiciousEvents() {
  const remote = await apiRequest("/api/admin/suspicious-events");
  if (!remote) {
    showLogin("Server unavailable. Start the backend.");
    return [];
  }

  if (remote.ok && remote.data?.ok && Array.isArray(remote.data.suspiciousEvents)) {
    return remote.data.suspiciousEvents;
  }

  if (remote.status === 401) {
    showLogin("Session expired. Please log in again.");
    return [];
  }

  return [];
}

function formatTimestamp(value) {
  const at = Number(value || 0);
  if (!Number.isFinite(at) || at <= 0) return "-";
  return new Date(at).toLocaleString();
}

function formatNumberWithSpaces(value) {
  const n = Math.max(0, Math.floor(Number(value) || 0));
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

function getRankTier(clickers, totalClickers) {
  const total = Math.max(0, Number(totalClickers) || 0);
  const mine = Math.max(0, Number(clickers) || 0);
  const percent = total > 0 ? (mine / total) * 100 : 0;
  if (percent >= 10) return "gold";
  if (percent >= 5) return "silver";
  return "bronze";
}

function renderBadgeHtml(tier) {
  const cls = RANK_BADGE_CLASS_BY_TIER[tier] || RANK_BADGE_CLASS_BY_TIER.bronze;
  return `<span class="rank-badge ${cls}" aria-hidden="true"></span>`;
}

function buildBadgeState(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const clickersByUser = new Map();
  let totalClickers = 0;

  list.forEach((entry) => {
    const username = String(entry?.username || "");
    const clickers = Math.max(0, Math.floor(Number(entry?.clickers || 0)));
    if (!username) return;
    clickersByUser.set(username, clickers);
    totalClickers += clickers;
  });

  return { clickersByUser, totalClickers };
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function listTransfers() {
  const remote = await apiRequest("/api/admin/transfers");
  if (!remote) {
    showLogin("Server unavailable. Start the backend.");
    return [];
  }

  if (remote.ok && remote.data?.ok && Array.isArray(remote.data.transfers)) {
    return remote.data.transfers;
  }

  if (remote.status === 401) {
    showLogin("Session expired. Please log in again.");
    return [];
  }

  return [];
}

async function renderUsers(entries, badgeState) {
  usersTableBody.innerHTML = "";

  if (entries.length === 0) {
    const tr = document.createElement("tr");
    tr.innerHTML = "<td colspan=\"3\">No users yet.</td>";
    usersTableBody.appendChild(tr);
    return;
  }

  entries.forEach((entry) => {
    const username = entry.username;
    const clicks = Number(entry.clickers || 0);
    const tr = document.createElement("tr");

    const nameTd = document.createElement("td");
    const tier = getRankTier(clicks, badgeState.totalClickers);
    nameTd.innerHTML = `<span class="name-with-badge">${renderBadgeHtml(tier)}<span>${escapeHtml(username)}</span></span>`;

    const clickTd = document.createElement("td");
    clickTd.textContent = formatNumberWithSpaces(clicks);

    const actionTd = document.createElement("td");
    const wrap = document.createElement("div");
    wrap.className = "row-actions";

    const input = document.createElement("input");
    input.className = "small";
    input.type = "number";
    input.min = "0";
    input.step = "1";
    input.value = String(clicks);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.textContent = "Save";
    saveBtn.addEventListener("click", async () => {
      const ok = await updateUserProgress(username, input.value);
      if (ok) renderAll();
    });

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "ghost";
    resetBtn.textContent = "Reset";
    resetBtn.addEventListener("click", async () => {
      const ok = await updateUserProgress(username, 0);
      if (ok) renderAll();
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "danger";
    deleteBtn.textContent = "Delete User";
    deleteBtn.addEventListener("click", async () => {
      const confirmed = window.confirm(`Delete user \"${username}\"?`);
      if (!confirmed) return;
      const ok = await deleteUser(username);
      if (ok) renderAll();
    });

    wrap.appendChild(input);
    wrap.appendChild(saveBtn);
    wrap.appendChild(resetBtn);
    wrap.appendChild(deleteBtn);
    actionTd.appendChild(wrap);

    tr.appendChild(nameTd);
    tr.appendChild(clickTd);
    tr.appendChild(actionTd);
    usersTableBody.appendChild(tr);
  });
}

async function renderSuspiciousEvents() {
  const entries = await listSuspiciousEvents();
  suspiciousEventsBody.innerHTML = "";

  if (entries.length === 0) {
    const tr = document.createElement("tr");
    tr.innerHTML = "<td colspan=\"5\">No suspicious events.</td>";
    suspiciousEventsBody.appendChild(tr);
    return;
  }

  entries.slice().reverse().forEach((entry) => {
    const tr = document.createElement("tr");

    const timeTd = document.createElement("td");
    timeTd.textContent = formatTimestamp(entry.at);

    const userTd = document.createElement("td");
    userTd.textContent = entry.username || "-";

    const ipTd = document.createElement("td");
    ipTd.textContent = entry.ip || "-";

    const reasonTd = document.createElement("td");
    reasonTd.textContent = entry.reason || "-";

    const detailsTd = document.createElement("td");
    detailsTd.textContent = entry.details || "-";

    tr.appendChild(timeTd);
    tr.appendChild(userTd);
    tr.appendChild(ipTd);
    tr.appendChild(reasonTd);
    tr.appendChild(detailsTd);
    suspiciousEventsBody.appendChild(tr);
  });
}

async function renderTransfers(badgeState) {
  const entries = await listTransfers();
  adminTransfersList.innerHTML = "";

  if (entries.length === 0) {
    adminTransfersList.innerHTML = '<p class="muted">Няма плащания.</p>';
    return;
  }

  adminTransfersList.innerHTML = entries
    .map((entry) => {
      const from = escapeHtml(entry?.from || "-");
      const to = escapeHtml(entry?.to || "-");
      const fromClickers = badgeState.clickersByUser.get(String(entry?.from || "")) || 0;
      const toClickers = badgeState.clickersByUser.get(String(entry?.to || "")) || 0;
      const fromTier = getRankTier(fromClickers, badgeState.totalClickers);
      const toTier = getRankTier(toClickers, badgeState.totalClickers);
      const amount = Number(entry?.amount || 0);
      const at = escapeHtml(formatTimestamp(entry?.at).replace(",", ""));
      return `<article class="admin-transfer-item"><span class="name-with-badge">${renderBadgeHtml(fromTier)}<span>${from}</span></span> -> <span class="name-with-badge">${renderBadgeHtml(toTier)}<span>${to}</span></span> | ${formatNumberWithSpaces(amount)} clickers | ${at}</article>`;
    })
    .join("");
}

async function renderAll() {
  const users = await listUsers();
  const badgeState = buildBadgeState(users);
  await Promise.all([renderUsers(users, badgeState), renderSuspiciousEvents(), renderTransfers(badgeState)]);
}

adminLoginForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  adminLoginSubmit.disabled = true;
  try {
    const remote = await apiRequest("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password: adminPassword.value }),
    });

    if (!remote) {
      adminLoginMessage.textContent = "Server unavailable. Start the backend and try again.";
      return;
    }

    if (!remote.ok || !remote.data?.ok) {
      adminLoginMessage.textContent = remote.data?.message || "Wrong password.";
      return;
    }

    showPanel();
  } finally {
    adminLoginSubmit.disabled = false;
  }
});

adminLogout.addEventListener("click", async () => {
  await apiRequest("/api/admin/logout", { method: "POST" });
  showLogin("Изход успешен.");
});

refreshData.addEventListener("click", renderAll);

(async function init() {
  const remote = await apiRequest("/api/admin/session");
  if (!remote) {
    showLogin("Server unavailable. Start the backend.");
    return;
  }

  if (remote.ok && remote.data?.ok) {
    showPanel();
    return;
  }

  showLogin();
}());
