const backButton = document.getElementById("backButton");
const chatMessages = document.getElementById("chatMessages");
const chatForm = document.getElementById("chatForm");
const chatInput = document.getElementById("chatInput");
const sendButton = document.getElementById("sendButton");
const chatMessage = document.getElementById("chatMessage");

let currentUser = null;
let pollTimer = null;
let lastRenderCount = 0;

const RANK_BADGE_CLASS_BY_TIER = {
  bronze: "rank-badge--bronze",
  silver: "rank-badge--silver",
  gold: "rank-badge--gold",
};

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

function isNearBottom() {
  const threshold = 40;
  const delta = chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight;
  return delta <= threshold;
}

function renderBadgeHtml(tier) {
  const cls = RANK_BADGE_CLASS_BY_TIER[tier] || RANK_BADGE_CLASS_BY_TIER.bronze;
  return `<span class="rank-badge ${cls}" aria-hidden="true"></span>`;
}

function renderMessages(messages, rankByUser) {
  const safe = Array.isArray(messages) ? messages : [];
  const shouldStickToBottom = lastRenderCount === 0 || isNearBottom();

  if (safe.length === 0) {
    chatMessages.innerHTML = '<p class="chat-empty">Все още няма съобщения.</p>';
    lastRenderCount = 0;
    return;
  }

  chatMessages.innerHTML = safe
    .map((entry) => {
      const at = formatDateTime(entry?.at);
      const username = escapeHtml(entry?.username || "-");
      const text = escapeHtml(entry?.text || "");
      const tier = String(rankByUser?.[entry?.username] || "bronze");
      return `<article class="chat-item"><div class="chat-line"><span class="chat-meta">${at}</span> | <span class="chat-user-with-badge">${renderBadgeHtml(tier)}<span class="chat-user">${username}</span></span>: ${text}</div></article>`;
    })
    .join("");

  if (shouldStickToBottom) {
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }
  lastRenderCount = safe.length;
}

async function refreshMessages() {
  const remote = await apiRequest("/api/chat/global");
  if (!remote) {
    chatMessage.textContent = "Server unavailable. Start the backend.";
    return;
  }
  if (!remote.ok || !remote.data?.ok) {
    if (remote.status === 401) {
      goBackToGame();
      return;
    }
    chatMessage.textContent = remote.data?.message || "Грешка при зареждане на чата.";
    return;
  }
  renderMessages(remote.data.messages, remote.data.rankByUser);
}

async function initPage() {
  const session = await apiRequest("/api/auth/session");
  if (!session || !session.ok || !session.data?.ok || !session.data.username) {
    goBackToGame();
    return;
  }
  currentUser = session.data.username;
  await refreshMessages();

  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    refreshMessages();
  }, 2500);
}

backButton.addEventListener("click", goBackToGame);

chatForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) return;

  const text = chatInput.value.trim();
  if (!text) return;

  sendButton.disabled = true;
  chatMessage.textContent = "";
  try {
    const remote = await apiRequest("/api/chat/global", {
      method: "POST",
      body: JSON.stringify({ text }),
    });

    if (!remote) {
      chatMessage.textContent = "Server unavailable. Start the backend and try again.";
      return;
    }
    if (!remote.ok || !remote.data?.ok) {
      if (remote.status === 401) {
        goBackToGame();
        return;
      }
      chatMessage.textContent = remote.data?.message || "Грешка при изпращане.";
      return;
    }

    chatInput.value = "";
    await refreshMessages();
    chatMessages.scrollTop = chatMessages.scrollHeight;
  } finally {
    sendButton.disabled = false;
    chatInput.focus();
  }
});

window.addEventListener("focus", () => {
  refreshMessages();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshMessages();
});

window.addEventListener("beforeunload", () => {
  if (pollTimer) clearInterval(pollTimer);
});

initPage();
