const backButton = document.getElementById("backButton");
const currentUserName = document.getElementById("currentUserName");
const currentBalance = document.getElementById("currentBalance");
const transferForm = document.getElementById("transferForm");
const transferRecipient = document.getElementById("transferRecipient");
const transferAmount = document.getElementById("transferAmount");
const transferButton = document.getElementById("transferButton");
const transferMessage = document.getElementById("transferMessage");
const historyList = document.getElementById("historyList");

let currentUser = null;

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

function renderTransferHistory(transfers, rankByUser) {
  if (!historyList) return;

  const validTransfers = Array.isArray(transfers)
    ? transfers.filter((entry) => {
        const from = String(entry?.from || "").trim();
        const to = String(entry?.to || "").trim();
        const amount = Number(entry?.amount);
        const at = Number(entry?.at);
        return Boolean(from && to && Number.isFinite(amount) && amount > 0 && Number.isFinite(at) && at > 0);
      })
    : [];

  if (validTransfers.length === 0) {
    historyList.innerHTML = '<p class="history-empty">Няма транзакции.</p>';
    return;
  }

  historyList.innerHTML = validTransfers
    .map((entry) => {
      const from = escapeHtml(entry?.from || "-");
      const to = escapeHtml(entry?.to || "-");
      const fromTier = String(rankByUser?.[entry?.from] || "bronze");
      const toTier = String(rankByUser?.[entry?.to] || "bronze");
      const amount = Number(entry?.amount || 0);
      const at = formatDateTime(entry?.at);
      return `<article class="history-item"><span class="name-with-badge">${renderBadgeHtml(fromTier)}<span>${from}</span></span> -> <span class="name-with-badge">${renderBadgeHtml(toTier)}<span>${to}</span></span> | ${amount} clickers | ${at}</article>`;
    })
    .join("");
}

async function syncTransferHistory() {
  if (!currentUser || !historyList) return;

  const remote = await apiRequest("/api/transfers/history");
  if (!remote) {
    historyList.innerHTML = '<p class="history-empty">Сървърът не отговаря.</p>';
    return;
  }

  if (!remote.ok || !remote.data?.ok) {
    if (remote.status === 401) {
      goBackToGame();
      return;
    }
    if (remote.status === 404) {
      historyList.innerHTML = '<p class="history-empty">Историята не е налична. Рестартирай backend сървъра.</p>';
      return;
    }
    const reason = escapeHtml(remote.data?.message || `HTTP ${remote.status}`);
    historyList.innerHTML = `<p class="history-empty">Грешка при зареждане на историята: ${reason}</p>`;
    return;
  }

  renderTransferHistory(remote.data.transfers, remote.data.rankByUser);
}

async function syncBalance() {
  if (!currentUser) return;

  const remote = await apiRequest("/api/progress/me");
  if (remote && remote.ok && remote.data?.ok) {
    currentBalance.textContent = String(Number(remote.data.clickers || 0));
    return;
  }

  if (remote && remote.status === 401) {
    goBackToGame();
    return;
  }

  currentBalance.textContent = "0";
}

async function renderRecipients() {
  if (!currentUser) return;

  const remote = await apiRequest("/api/users/recipients");
  if (!remote) {
    transferMessage.textContent = "Server unavailable. Start the backend.";
    transferRecipient.innerHTML = "";
    transferRecipient.disabled = true;
    transferButton.disabled = true;
    return;
  }

  if (!remote.ok || !remote.data?.ok) {
    if (remote.status === 401) {
      goBackToGame();
      return;
    }

    transferMessage.textContent = remote.data?.message || "Failed to load recipients.";
    transferRecipient.innerHTML = "";
    transferRecipient.disabled = true;
    transferButton.disabled = true;
    return;
  }

  const recipients = Array.isArray(remote.data.recipients) ? remote.data.recipients : [];

  transferRecipient.innerHTML = "";
  transferMessage.textContent = "";

  if (recipients.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Няма други потребители";
    transferRecipient.appendChild(option);
    transferRecipient.disabled = true;
    transferButton.disabled = true;
    return;
  }

  recipients.forEach((name) => {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    transferRecipient.appendChild(option);
  });

  transferRecipient.disabled = false;
  transferButton.disabled = false;
}

async function initPage() {
  const session = await apiRequest("/api/auth/session");
  if (!session || !session.ok || !session.data?.ok || !session.data.username) {
    goBackToGame();
    return;
  }

  currentUser = session.data.username;
  currentUserName.textContent = currentUser;

  await Promise.all([syncBalance(), renderRecipients(), syncTransferHistory()]);
}

backButton.addEventListener("click", goBackToGame);

transferForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser) return;

  const recipient = transferRecipient.value;
  const amount = Number(transferAmount.value);

  if (!recipient) {
    transferMessage.textContent = "Избери получател.";
    return;
  }

  if (!Number.isInteger(amount) || amount <= 0) {
    transferMessage.textContent = "Въведи валидно количество.";
    return;
  }

  const remote = await apiRequest("/api/transfers", {
    method: "POST",
    body: JSON.stringify({ recipient, amount }),
  });

  if (!remote) {
    transferMessage.textContent = "Server unavailable. Start the backend and try again.";
    return;
  }

  if (!remote.ok || !remote.data?.ok) {
    transferMessage.textContent = remote.data?.message || "Грешка при превод.";
    await Promise.all([renderRecipients(), syncBalance(), syncTransferHistory()]);
    return;
  }

  transferAmount.value = "";
  currentBalance.textContent = String(Number(remote.data.senderBalance || 0));
  transferMessage.textContent = remote.data.message || `Изпрати ${amount} clickers към ${recipient}.`;
  await syncTransferHistory();
});

window.addEventListener("focus", () => {
  initPage();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) initPage();
});

initPage();

