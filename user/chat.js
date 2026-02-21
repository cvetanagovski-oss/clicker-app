const backButton = document.getElementById("backButton");
const globalTabButton = document.getElementById("globalTabButton");
const privateTabButton = document.getElementById("privateTabButton");
const privateTabUnreadDot = document.getElementById("privateTabUnreadDot");
const globalPanel = document.getElementById("globalPanel");
const privatePanel = document.getElementById("privatePanel");

const globalMessages = document.getElementById("globalMessages");
const globalForm = document.getElementById("globalForm");
const globalInput = document.getElementById("globalInput");
const globalSendButton = document.getElementById("globalSendButton");
const globalStatus = document.getElementById("globalStatus");

const threadsSearch = document.getElementById("threadsSearch");
const unreadOnlyCheckbox = document.getElementById("unreadOnlyCheckbox");
const threadsList = document.getElementById("threadsList");
const conversationTitle = document.getElementById("conversationTitle");
const privateMessages = document.getElementById("privateMessages");
const privateForm = document.getElementById("privateForm");
const privateInput = document.getElementById("privateInput");
const privateSendButton = document.getElementById("privateSendButton");
const privateStatus = document.getElementById("privateStatus");

const RANK_BADGE_CLASS_BY_TIER = {
  bronze: "rank-badge--bronze",
  silver: "rank-badge--silver",
  gold: "rank-badge--gold",
};

const CHAT_MODE_KEY = "clicker_last_chat_mode";

let currentUser = null;
let activeMode = "global";
let pollTimer = null;

let globalLastCount = 0;

let threads = [];
let selectedPartner = null;
let rankByUser = {};
let privateLastCount = 0;

async function apiRequest(path, options = {}) {
  try {
    const response = await fetch(path, {
      credentials: "include",
      headers: { "Content-Type": "application/json" },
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

function goBackToGame() {
  window.location.href = "index.html";
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDateTime(timestamp) {
  const at = new Date(Number(timestamp || 0));
  if (Number.isNaN(at.getTime())) return "-";
  return new Intl.DateTimeFormat("bg-BG", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(at).replace(",", "");
}

function renderBadgeHtml(tier) {
  const cls = RANK_BADGE_CLASS_BY_TIER[tier] || RANK_BADGE_CLASS_BY_TIER.bronze;
  return `<span class="rank-badge ${cls}" aria-hidden="true"></span>`;
}

function setPrivateUnreadIndicator(hasUnread) {
  if (!privateTabUnreadDot) return;
  privateTabUnreadDot.classList.toggle("hidden", !hasUnread);
}

function isNearBottom(node) {
  const threshold = 40;
  const delta = node.scrollHeight - node.scrollTop - node.clientHeight;
  return delta <= threshold;
}

function setChatMode(mode) {
  activeMode = mode === "private" ? "private" : "global";
  globalTabButton.classList.toggle("active", activeMode === "global");
  privateTabButton.classList.toggle("active", activeMode === "private");
  globalTabButton.setAttribute("aria-selected", String(activeMode === "global"));
  privateTabButton.setAttribute("aria-selected", String(activeMode === "private"));
  globalPanel.classList.toggle("hidden", activeMode !== "global");
  privatePanel.classList.toggle("hidden", activeMode !== "private");
  localStorage.setItem(CHAT_MODE_KEY, activeMode);
}

function renderGlobalMessages(messages) {
  const safe = Array.isArray(messages) ? messages : [];
  const stickBottom = globalLastCount === 0 || isNearBottom(globalMessages);

  if (!safe.length) {
    globalMessages.innerHTML = '<p class="global-empty">Все още няма съобщения.</p>';
    globalLastCount = 0;
    return;
  }

  globalMessages.innerHTML = safe
    .map((entry) => {
      const at = formatDateTime(entry?.at);
      const username = escapeHtml(entry?.username || "-");
      const tier = String(rankByUser?.[entry?.username] || "bronze");
      const text = escapeHtml(entry?.text || "");
      return `<article class="global-item"><div class="line"><span class="meta">${at}</span> | <span class="user-with-badge">${renderBadgeHtml(tier)}<span class="user">${username}</span></span>: ${text}</div></article>`;
    })
    .join("");

  if (stickBottom) globalMessages.scrollTop = globalMessages.scrollHeight;
  globalLastCount = safe.length;
}

async function refreshGlobalChat() {
  const remote = await apiRequest("/api/chat/global");
  if (!remote) {
    globalStatus.textContent = "Server unavailable. Start the backend.";
    return;
  }
  if (!remote.ok || !remote.data?.ok) {
    if (remote.status === 401) {
      goBackToGame();
      return;
    }
    globalStatus.textContent = remote.data?.message || "Грешка при зареждане на общия чат.";
    return;
  }
  rankByUser = remote.data.rankByUser || rankByUser;
  renderGlobalMessages(remote.data.messages);
}

function getFilteredThreads() {
  const q = String(threadsSearch.value || "").trim().toLowerCase();
  const unreadOnly = Boolean(unreadOnlyCheckbox?.checked);
  return threads.filter((t) => {
    const username = String(t.username || "").toLowerCase();
    const matchesSearch = !q || username.includes(q);
    const matchesUnread = !unreadOnly || Number(t.unreadCount || 0) > 0;
    return matchesSearch && matchesUnread;
  });
}

function renderThreads() {
  const visible = getFilteredThreads();
  if (!visible.length) {
    const unreadOnly = Boolean(unreadOnlyCheckbox?.checked);
    threadsList.innerHTML = threads.length
      ? (unreadOnly
          ? '<p class="thread-empty">Няма непрочетени съобщения.</p>'
          : '<p class="thread-empty">Няма съвпадения за търсенето.</p>')
      : '<p class="thread-empty">Няма потребители.</p>';
    return;
  }

  threadsList.innerHTML = visible
    .map((thread) => {
      const username = String(thread.username || "");
      const activeClass = username === selectedPartner ? " active" : "";
      const tier = String(rankByUser?.[username] || "bronze");
      const unread = Number(thread.unreadCount || 0) > 0;
      const unreadDot = unread ? '<span class="unread-dot" aria-hidden="true"></span>' : "";
      const lastText = escapeHtml(thread.lastText || "");
      return `<button class="thread-item${activeClass}" type="button" data-user="${escapeHtml(username)}"><div class="thread-top"><span class="user-with-badge">${renderBadgeHtml(tier)}<span class="thread-name">${escapeHtml(username)}</span></span>${unreadDot}</div><div class="thread-last">${lastText || "&nbsp;"}</div></button>`;
    })
    .join("");
}

function renderConversationHeader() {
  conversationTitle.textContent = selectedPartner ? `Разговор с ${selectedPartner}` : "Избери потребител";
}

function renderPrivateMessages(messages) {
  const safe = Array.isArray(messages) ? messages : [];
  const stickBottom = privateLastCount === 0 || isNearBottom(privateMessages);

  if (!selectedPartner) {
    privateMessages.innerHTML = '<p class="private-empty">Избери потребител отляво.</p>';
    privateLastCount = 0;
    return;
  }
  if (!safe.length) {
    privateMessages.innerHTML = '<p class="private-empty">Няма съобщения. Започни разговора.</p>';
    privateLastCount = 0;
    return;
  }

  privateMessages.innerHTML = safe
    .map((entry) => {
      const from = String(entry?.from || "");
      const tier = String(rankByUser?.[from] || "bronze");
      const cls = from === currentUser ? "private-item mine" : "private-item";
      const at = formatDateTime(entry?.at);
      const user = escapeHtml(from);
      const text = escapeHtml(entry?.text || "");
      return `<article class="${cls}"><div class="line"><span class="meta">${at}</span> | <span class="user-with-badge">${renderBadgeHtml(tier)}<span class="user">${user}</span></span>: ${text}</div></article>`;
    })
    .join("");

  if (stickBottom) privateMessages.scrollTop = privateMessages.scrollHeight;
  privateLastCount = safe.length;
}

async function refreshThreads() {
  const remote = await apiRequest("/api/chat/private/threads");
  if (!remote) {
    privateStatus.textContent = "Server unavailable. Start the backend.";
    return;
  }
  if (!remote.ok || !remote.data?.ok) {
    if (remote.status === 401) {
      goBackToGame();
      return;
    }
    privateStatus.textContent = remote.data?.message || "Грешка при зареждане на разговорите.";
    return;
  }

  threads = Array.isArray(remote.data.threads) ? remote.data.threads : [];
  rankByUser = remote.data.rankByUser || rankByUser;
  setPrivateUnreadIndicator(Boolean(remote.data.hasUnread));
  if (!selectedPartner || !threads.some((t) => t.username === selectedPartner)) {
    selectedPartner = threads[0]?.username || null;
    privateLastCount = 0;
  }
  renderThreads();
  renderConversationHeader();
}

async function refreshPrivateMessages() {
  if (!selectedPartner) {
    renderPrivateMessages([]);
    return;
  }
  const remote = await apiRequest(`/api/chat/private/${encodeURIComponent(selectedPartner)}`);
  if (!remote) {
    privateStatus.textContent = "Server unavailable. Start the backend.";
    return;
  }
  if (!remote.ok || !remote.data?.ok) {
    if (remote.status === 401) {
      goBackToGame();
      return;
    }
    privateStatus.textContent = remote.data?.message || "Грешка при зареждане на съобщенията.";
    return;
  }

  rankByUser = remote.data.rankByUser || rankByUser;
  renderPrivateMessages(remote.data.messages);
}

async function refreshPrivateChat() {
  await refreshThreads();
  await refreshPrivateMessages();
}

async function refreshUnreadSummary() {
  const remote = await apiRequest("/api/chat/private/unread-summary");
  if (!remote || !remote.ok || !remote.data?.ok) return;
  setPrivateUnreadIndicator(Boolean(remote.data.hasUnread));

  const unreadByUser = remote.data.unreadByUser || {};
  threads = threads.map((thread) => ({
    ...thread,
    unreadCount: Number(unreadByUser[thread.username] || 0),
  }));
  renderThreads();
}

async function initPage() {
  const session = await apiRequest("/api/auth/session");
  if (!session || !session.ok || !session.data?.ok || !session.data.username) {
    goBackToGame();
    return;
  }
  currentUser = session.data.username;
  threadsSearch.value = "";

  const savedMode = localStorage.getItem(CHAT_MODE_KEY);
  setChatMode(savedMode === "private" ? "private" : "global");

  await refreshGlobalChat();
  await refreshPrivateChat();
  await refreshUnreadSummary();

  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (activeMode === "global") {
      await refreshGlobalChat();
    } else {
      await refreshPrivateChat();
    }
    await refreshUnreadSummary();
  }, 2500);
}

backButton.addEventListener("click", goBackToGame);

globalTabButton.addEventListener("click", async () => {
  setChatMode("global");
  await refreshGlobalChat();
});

privateTabButton.addEventListener("click", async () => {
  setChatMode("private");
  await refreshPrivateChat();
  await refreshUnreadSummary();
});

globalForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = String(globalInput.value || "").trim();
  if (!text) return;

  globalSendButton.disabled = true;
  globalStatus.textContent = "";
  try {
    const remote = await apiRequest("/api/chat/global", {
      method: "POST",
      body: JSON.stringify({ text }),
    });
    if (!remote) {
      globalStatus.textContent = "Server unavailable. Start the backend and try again.";
      return;
    }
    if (!remote.ok || !remote.data?.ok) {
      if (remote.status === 401) {
        goBackToGame();
        return;
      }
      globalStatus.textContent = remote.data?.message || "Грешка при изпращане.";
      return;
    }
    globalInput.value = "";
    await refreshGlobalChat();
    globalMessages.scrollTop = globalMessages.scrollHeight;
  } finally {
    globalSendButton.disabled = false;
    globalInput.focus();
  }
});

threadsSearch.addEventListener("input", () => {
  renderThreads();
});

unreadOnlyCheckbox?.addEventListener("change", () => {
  renderThreads();
});

threadsList.addEventListener("click", async (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest(".thread-item");
  if (!button) return;
  const nextUser = String(button.getAttribute("data-user") || "");
  if (!nextUser || nextUser === selectedPartner) return;
  selectedPartner = nextUser;
  privateLastCount = 0;
  renderThreads();
  renderConversationHeader();
  await refreshPrivateMessages();
  await refreshUnreadSummary();
});

privateForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedPartner) return;
  const text = String(privateInput.value || "").trim();
  if (!text) return;

  privateSendButton.disabled = true;
  privateStatus.textContent = "";
  try {
    const remote = await apiRequest(`/api/chat/private/${encodeURIComponent(selectedPartner)}`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
    if (!remote) {
      privateStatus.textContent = "Server unavailable. Start the backend and try again.";
      return;
    }
    if (!remote.ok || !remote.data?.ok) {
      if (remote.status === 401) {
        goBackToGame();
        return;
      }
      privateStatus.textContent = remote.data?.message || "Грешка при изпращане.";
      return;
    }
    privateInput.value = "";
    await refreshPrivateChat();
    privateMessages.scrollTop = privateMessages.scrollHeight;
  } finally {
    privateSendButton.disabled = false;
    privateInput.focus();
  }
});

window.addEventListener("focus", async () => {
  if (activeMode === "global") {
    await refreshGlobalChat();
  } else {
    await refreshPrivateChat();
  }
  await refreshUnreadSummary();
});

document.addEventListener("visibilitychange", async () => {
  if (document.hidden) return;
  if (activeMode === "global") {
    await refreshGlobalChat();
  } else {
    await refreshPrivateChat();
  }
  await refreshUnreadSummary();
});

window.addEventListener("beforeunload", () => {
  if (pollTimer) clearInterval(pollTimer);
});

initPage();
