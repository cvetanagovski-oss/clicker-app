const backButton = document.getElementById("backButton");
const threadsSearch = document.getElementById("threadsSearch");
const threadsList = document.getElementById("threadsList");
const conversationTitle = document.getElementById("conversationTitle");
const messagesList = document.getElementById("messagesList");
const messageForm = document.getElementById("messageForm");
const messageInput = document.getElementById("messageInput");
const sendButton = document.getElementById("sendButton");
const statusMessage = document.getElementById("statusMessage");

const RANK_BADGE_CLASS_BY_TIER = {
  bronze: "rank-badge--bronze",
  silver: "rank-badge--silver",
  gold: "rank-badge--gold",
};

let currentUser = null;
let selectedPartner = null;
let threads = [];
let rankByUser = {};
let pollTimer = null;
let lastMessageCount = 0;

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

function getFilteredThreads() {
  const q = String(threadsSearch?.value || "").trim().toLowerCase();
  if (!q) return threads;
  return threads.filter((thread) => String(thread.username || "").toLowerCase().includes(q));
}

function renderThreads() {
  const visible = getFilteredThreads();
  if (!visible.length) {
    threadsList.innerHTML = threads.length
      ? '<p class="thread-empty">Няма съвпадения за търсенето.</p>'
      : '<p class="thread-empty">Няма потребители.</p>';
    return;
  }

  threadsList.innerHTML = visible
    .map((thread) => {
      const username = String(thread.username || "");
      const activeClass = username === selectedPartner ? " active" : "";
      const tier = String(rankByUser?.[username] || "bronze");
      const lastText = escapeHtml(thread.lastText || "");
      return `<button class="thread-item${activeClass}" type="button" data-user="${escapeHtml(username)}"><div class="thread-top"><span class="user-with-badge">${renderBadgeHtml(tier)}<span class="thread-name">${escapeHtml(username)}</span></span></div><div class="thread-last">${lastText || "&nbsp;"}</div></button>`;
    })
    .join("");
}

function isNearBottom() {
  const threshold = 40;
  const delta = messagesList.scrollHeight - messagesList.scrollTop - messagesList.clientHeight;
  return delta <= threshold;
}

function renderMessages(messages) {
  const safe = Array.isArray(messages) ? messages : [];
  const shouldStickBottom = lastMessageCount === 0 || isNearBottom();

  if (!selectedPartner) {
    messagesList.innerHTML = '<p class="messages-empty">Избери потребител отляво.</p>';
    lastMessageCount = 0;
    return;
  }

  if (!safe.length) {
    messagesList.innerHTML = '<p class="messages-empty">Няма съобщения. Започни разговора.</p>';
    lastMessageCount = 0;
    return;
  }

  messagesList.innerHTML = safe
    .map((entry) => {
      const from = String(entry?.from || "");
      const tier = String(rankByUser?.[from] || "bronze");
      const isMine = from === currentUser;
      const cls = isMine ? "message-item mine" : "message-item";
      const at = formatDateTime(entry?.at);
      const user = escapeHtml(from);
      const text = escapeHtml(entry?.text || "");
      return `<article class="${cls}"><div class="message-line"><span class="message-meta">${at}</span> | <span class="user-with-badge">${renderBadgeHtml(tier)}<span class="message-user">${user}</span></span>: ${text}</div></article>`;
    })
    .join("");

  if (shouldStickBottom) {
    messagesList.scrollTop = messagesList.scrollHeight;
  }
  lastMessageCount = safe.length;
}

async function loadThreads() {
  const remote = await apiRequest("/api/chat/private/threads");
  if (!remote) {
    statusMessage.textContent = "Server unavailable. Start the backend.";
    return;
  }
  if (!remote.ok || !remote.data?.ok) {
    if (remote.status === 401) {
      goBackToGame();
      return;
    }
    statusMessage.textContent = remote.data?.message || "Грешка при зареждане на разговорите.";
    return;
  }

  threads = Array.isArray(remote.data.threads) ? remote.data.threads : [];
  rankByUser = remote.data.rankByUser || {};

  if (!selectedPartner || !threads.some((item) => item.username === selectedPartner)) {
    selectedPartner = threads[0]?.username || null;
  }

  renderThreads();
  renderConversationHeader();
}

function renderConversationHeader() {
  if (!selectedPartner) {
    conversationTitle.textContent = "Избери потребител";
    return;
  }
  conversationTitle.textContent = `Разговор с ${selectedPartner}`;
}

async function loadMessages() {
  if (!selectedPartner) {
    renderMessages([]);
    return;
  }

  const remote = await apiRequest(`/api/chat/private/${encodeURIComponent(selectedPartner)}`);
  if (!remote) {
    statusMessage.textContent = "Server unavailable. Start the backend.";
    return;
  }
  if (!remote.ok || !remote.data?.ok) {
    if (remote.status === 401) {
      goBackToGame();
      return;
    }
    if (remote.status === 404) {
      statusMessage.textContent = "Потребителят вече не съществува.";
      await loadThreads();
      renderMessages([]);
      return;
    }
    statusMessage.textContent = remote.data?.message || "Грешка при зареждане на съобщенията.";
    return;
  }

  rankByUser = remote.data.rankByUser || rankByUser;
  renderMessages(remote.data.messages);
}

async function refreshAll() {
  await loadThreads();
  await loadMessages();
}

async function initPage() {
  const session = await apiRequest("/api/auth/session");
  if (!session || !session.ok || !session.data?.ok || !session.data.username) {
    goBackToGame();
    return;
  }
  currentUser = session.data.username;
  if (threadsSearch) threadsSearch.value = "";
  await refreshAll();

  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    refreshAll();
  }, 2500);
}

backButton.addEventListener("click", goBackToGame);

threadsSearch?.addEventListener("input", () => {
  renderThreads();
});

threadsList.addEventListener("click", async (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest(".thread-item");
  if (!button) return;
  const nextUser = String(button.getAttribute("data-user") || "");
  if (!nextUser || nextUser === selectedPartner) return;
  selectedPartner = nextUser;
  lastMessageCount = 0;
  renderThreads();
  renderConversationHeader();
  await loadMessages();
});

messageForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedPartner || !currentUser) return;

  const text = String(messageInput.value || "").trim();
  if (!text) return;

  sendButton.disabled = true;
  statusMessage.textContent = "";
  try {
    const remote = await apiRequest(`/api/chat/private/${encodeURIComponent(selectedPartner)}`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });

    if (!remote) {
      statusMessage.textContent = "Server unavailable. Start the backend and try again.";
      return;
    }
    if (!remote.ok || !remote.data?.ok) {
      if (remote.status === 401) {
        goBackToGame();
        return;
      }
      statusMessage.textContent = remote.data?.message || "Грешка при изпращане.";
      return;
    }

    messageInput.value = "";
    await refreshAll();
    messagesList.scrollTop = messagesList.scrollHeight;
  } finally {
    sendButton.disabled = false;
    messageInput.focus();
  }
});

window.addEventListener("focus", () => {
  refreshAll();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshAll();
});

window.addEventListener("beforeunload", () => {
  if (pollTimer) clearInterval(pollTimer);
});

initPage();
