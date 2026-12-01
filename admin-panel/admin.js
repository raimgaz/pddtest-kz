(function () {
  "use strict";

  const STORAGE_API_KEY = "pdd_admin_api_url_v1";
  const STORAGE_TOKEN_KEY = "pdd_admin_token_v1";

  let apiUrl = "";
  let adminToken = "";
  let allUsers = [];
  let activeFilter = "all";
  let toastTimeout = null;

  // DOM
  const loginScreen = document.getElementById("admin-login-screen");
  const adminApp = document.getElementById("admin-app");
  const loginForm = document.getElementById("admin-login-form");
  const apiUrlField = document.getElementById("api-url-field");
  const btnToggleApiUrl = document.getElementById("btn-toggle-api-url");
  const inputApiUrl = document.getElementById("input-api-url");
  const inputAdminLogin = document.getElementById("input-admin-login");
  const inputAdminPass = document.getElementById("input-admin-pass");
  const btnAdminLogin = document.getElementById("btn-admin-login");
  const loginError = document.getElementById("admin-login-error");

  const connectedServerLabel = document.getElementById("connected-server-label");
  const storageModeBadge = document.getElementById("storage-mode-badge");
  const storageWarning = document.getElementById("storage-warning");
  const btnRefreshAll = document.getElementById("btn-refresh-all");
  const btnAdminLogout = document.getElementById("btn-admin-logout");

  const statTotalUsers = document.getElementById("stat-total-users");
  const statActiveUsers = document.getElementById("stat-active-users");
  const statBoundDevices = document.getElementById("stat-bound-devices");
  const statTotalQuestions = document.getElementById("stat-total-questions");

  const createForm = document.getElementById("create-user-form");
  const createError = document.getElementById("create-error");
  const newLoginInput = document.getElementById("new-login");
  const newPassInput = document.getElementById("new-password");
  const newNoteInput = document.getElementById("new-note");
  const newExpirySelect = document.getElementById("new-expiry");
  const btnGenPass = document.getElementById("btn-gen-pass");
  const btnCreateUser = document.getElementById("btn-create-user");
  const createdCredsBox = document.getElementById("created-creds-box");
  const createdCredsText = document.getElementById("created-creds-text");
  const btnCopyCreds = document.getElementById("btn-copy-creds");

  const usersCountSubtitle = document.getElementById("users-count-subtitle");
  const inputUserSearch = document.getElementById("input-user-search");
  const filterPills = document.querySelectorAll(".filter-pill");
  const usersListContainer = document.getElementById("users-list-container");

  // Edit modal DOM
  const editModal = document.getElementById("edit-modal");
  const editModalTitle = document.getElementById("edit-modal-title");
  const editForm = document.getElementById("edit-user-form");
  const editUserId = document.getElementById("edit-user-id");
  const editPassword = document.getElementById("edit-password");
  const editNote = document.getElementById("edit-note");
  const editExpiry = document.getElementById("edit-expiry");
  const btnGenEditPass = document.getElementById("btn-gen-edit-pass");
  const btnCloseEdit = document.getElementById("btn-close-edit");
  const btnCancelEdit = document.getElementById("btn-cancel-edit");

  const toastEl = document.getElementById("toast");

  function normalizeUrl(raw) {
    return String(raw || "").trim().replace(/\/+$/, "");
  }

  function guessDefaultApiUrl() {
    if (
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1" ||
      window.location.protocol === "file:"
    ) {
      return "http://localhost:3000";
    }
    const saved = localStorage.getItem(STORAGE_API_KEY);
    if (saved) return normalizeUrl(saved);
    if (window.PDD_DEFAULT_API_URL) return normalizeUrl(window.PDD_DEFAULT_API_URL);
    return "";
  }

  function getStudentSiteUrl() {
    if (
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1"
    ) {
      return "http://localhost:3000";
    }
    return normalizeUrl(window.PDD_STUDENT_SITE_URL || apiUrl);
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      toastEl.classList.add("hidden");
    }, 3000);
  }

  function generateReadablePassword() {
    const chars = "abcdefghjkmnpqrstuvwxyz23456789";
    let p = "";
    for (let i = 0; i < 8; i++) {
      if (i === 4) p += "-";
      p += chars[Math.floor(Math.random() * chars.length)];
    }
    return p;
  }

  function computeExpiryIso(daysStr) {
    if (!daysStr) return null;
    const days = Number(daysStr);
    if (!days || days <= 0) return null;
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  }

  function formatDate(iso) {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch {
      return iso;
    }
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function apiFetch(path, options = {}) {
    const headers = { "Content-Type": "application/json" };
    if (adminToken) {
      headers.Authorization = `Bearer ${adminToken}`;
    }
    const resp = await fetch(`${apiUrl}${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store"
    });
    const data = await resp.json().catch(() => ({}));
    return { ok: resp.ok, status: resp.status, data };
  }

  function showLogin(errorMsg) {
    adminToken = "";
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    adminApp.classList.add("hidden");
    loginScreen.classList.remove("hidden");
    if (errorMsg) {
      loginError.textContent = errorMsg;
      loginError.classList.remove("hidden");
    } else {
      loginError.classList.add("hidden");
    }
  }

  async function loadDashboardData() {
    const [statsRes, usersRes] = await Promise.all([
      apiFetch("/api/admin/stats"),
      apiFetch("/api/admin/users")
    ]);

    if (statsRes.status === 401 || usersRes.status === 401) {
      showLogin("Сессия администратора истекла. Войдите снова.");
      return;
    }

    if (statsRes.ok && statsRes.data) {
      const s = statsRes.data;
      statTotalUsers.textContent = s.totalUsers ?? 0;
      statActiveUsers.textContent = s.activeUsers ?? 0;
      statBoundDevices.textContent = s.boundDevices ?? 0;
      statTotalQuestions.textContent = (s.totalQuestions ?? 0).toLocaleString("ru-RU");

      const isPg = s.storageMode === "postgresql";
      storageModeBadge.textContent = isPg ? "БД: PostgreSQL" : "БД: Локальный JSON";
      const isRemoteRender = apiUrl.includes("onrender.com");
      storageWarning.classList.toggle("hidden", isPg || !isRemoteRender);
    }

    if (usersRes.ok && Array.isArray(usersRes.data.users)) {
      allUsers = usersRes.data.users;
      renderUsersList();
    }
  }

  function isUserExpired(u) {
    return Boolean(u.expires_at && new Date(u.expires_at).getTime() < Date.now());
  }

  function renderUsersList() {
    const q = (inputUserSearch.value || "").trim().toLowerCase();

    const filtered = allUsers.filter((u) => {
      if (activeFilter === "bound" && !u.device_bound) return false;
      if (activeFilter === "free" && u.device_bound) return false;
      if (activeFilter === "blocked" && u.is_active && !isUserExpired(u)) return false;

      if (q) {
        const hay = `${u.login} ${u.note || ""} ${u.device_label || ""} ${u.last_ip || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    usersCountSubtitle.textContent = `Показано ${filtered.length} из ${allUsers.length}`;
    usersListContainer.innerHTML = "";

    if (filtered.length === 0) {
      usersListContainer.innerHTML = `<div class="empty-state">Аккаунты не найдены. Создайте первого пользователя слева.</div>`;
      return;
    }

    filtered.forEach((u) => {
      const expired = isUserExpired(u);
      let statusHtml = `<span class="status-chip status-active">Активен</span>`;
      if (!u.is_active) {
        statusHtml = `<span class="status-chip status-blocked">Заблокирован</span>`;
      } else if (expired) {
        statusHtml = `<span class="status-chip status-expired">Срок истёк</span>`;
      }

      const deviceHtml = u.device_bound
        ? `<span class="device-chip bound">1/1 • ${escapeHtml(u.device_label || "Привязано")}</span>`
        : `<span class="device-chip free">0/1 • Устройство свободно</span>`;

      const expiryText = u.expires_at ? `До: ${formatDate(u.expires_at)}` : "Бессрочно";
      const seenText = u.last_seen_at ? `Был в сети: ${formatDate(u.last_seen_at)}` : "Ещё не входил";

      const card = document.createElement("div");
      card.className = "user-row-card";
      card.innerHTML = `
        <div class="user-main-info">
          <div class="user-title-line">
            <span class="user-login-text">${escapeHtml(u.login)}</span>
            ${statusHtml}
            ${u.note ? `<span class="user-note-text">— ${escapeHtml(u.note)}</span>` : ""}
          </div>
          <div class="user-meta-line">
            ${deviceHtml}
            <span>${expiryText}</span>
            <span>${seenText}</span>
          </div>
        </div>
        <div class="user-actions-group">
          <button type="button" class="btn-action-sm reset-dev" data-action="reset-device" ${
            u.device_bound ? "" : "disabled"
          } title="Отвязать текущее устройство и завершить сессию">Сбросить устр.</button>
          <button type="button" class="btn-action-sm" data-action="edit">Изменить</button>
          <button type="button" class="btn-action-sm" data-action="toggle-active">${
            u.is_active ? "Блок" : "Разблок"
          }</button>
          <button type="button" class="btn-action-sm danger" data-action="delete">Удалить</button>
        </div>
      `;

      card.querySelector('[data-action="reset-device"]').addEventListener("click", async () => {
        if (!confirm(`Сбросить привязанное устройство для "${u.login}"? Текущая сессия будет немедленно завершена.`)) {
          return;
        }
        const res = await apiFetch(`/api/admin/users/${u.id}/reset-device`, { method: "POST" });
        if (res.ok) {
          showToast(`Устройство для ${u.login} сброшено`);
          loadDashboardData();
        } else {
          showToast(res.data.error || "Ошибка сброса устройства");
        }
      });

      card.querySelector('[data-action="edit"]').addEventListener("click", () => {
        openEditModal(u);
      });

      card.querySelector('[data-action="toggle-active"]').addEventListener("click", async () => {
        const nextActive = !u.is_active;
        const res = await apiFetch(`/api/admin/users/${u.id}`, {
          method: "PATCH",
          body: { isActive: nextActive }
        });
        if (res.ok) {
          showToast(nextActive ? `Аккаунт ${u.login} разблокирован` : `Аккаунт ${u.login} заблокирован`);
          loadDashboardData();
        } else {
          showToast(res.data.error || "Ошибка обновления");
        }
      });

      card.querySelector('[data-action="delete"]').addEventListener("click", async () => {
        if (!confirm(`Удалить аккаунт "${u.login}" навсегда?`)) return;
        const res = await apiFetch(`/api/admin/users/${u.id}`, { method: "DELETE" });
        if (res.ok) {
          showToast(`Аккаунт ${u.login} удалён`);
          loadDashboardData();
        } else {
          showToast(res.data.error || "Ошибка удаления");
        }
      });

      usersListContainer.appendChild(card);
    });
  }

  function openEditModal(u) {
    editUserId.value = u.id;
    editModalTitle.textContent = `Аккаунт: ${u.login}`;
    editPassword.value = "";
    editNote.value = u.note || "";
    editExpiry.value = "keep";
    editModal.classList.remove("hidden");
  }

  function closeEditModal() {
    editModal.classList.add("hidden");
  }

  async function enterAdminDashboard() {
    connectedServerLabel.textContent = apiUrl;
    loginScreen.classList.add("hidden");
    adminApp.classList.remove("hidden");
    await loadDashboardData();
  }

  // ==================== EVENTS ====================
  btnToggleApiUrl.addEventListener("click", () => {
    apiUrlField.classList.toggle("hidden");
  });

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    loginError.classList.add("hidden");

    apiUrl = normalizeUrl(inputApiUrl.value) || guessDefaultApiUrl();
    const login = inputAdminLogin.value.trim();
    const password = inputAdminPass.value;

    if (!apiUrl) {
      loginError.textContent = "Укажите адрес основного сайта (например https://pddtest-kz.onrender.com).";
      loginError.classList.remove("hidden");
      return;
    }

    btnAdminLogin.disabled = true;
    try {
      const res = await apiFetch("/api/admin/login", {
        method: "POST",
        body: { login, password }
      });
      btnAdminLogin.disabled = false;

      if (!res.ok) {
        loginError.textContent = res.data.error || "Неверный логин или пароль администратора.";
        loginError.classList.remove("hidden");
        return;
      }

      adminToken = res.data.token;
      localStorage.setItem(STORAGE_API_KEY, apiUrl);
      localStorage.setItem(STORAGE_TOKEN_KEY, adminToken);
      inputAdminPass.value = "";
      await enterAdminDashboard();
    } catch (_) {
      btnAdminLogin.disabled = false;
      loginError.textContent = `Не удалось подключиться к ${apiUrl}. Проверьте адрес и что сервер запущен.`;
      loginError.classList.remove("hidden");
    }
  });

  btnAdminLogout.addEventListener("click", () => {
    showLogin("");
  });

  btnRefreshAll.addEventListener("click", async () => {
    await loadDashboardData();
    showToast("Данные обновлены");
  });

  btnGenPass.addEventListener("click", () => {
    newPassInput.value = generateReadablePassword();
  });

  btnGenEditPass.addEventListener("click", () => {
    editPassword.value = generateReadablePassword();
  });

  createForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    createError.classList.add("hidden");

    const login = newLoginInput.value.trim().toLowerCase();
    const password = newPassInput.value.trim();
    const note = newNoteInput.value.trim();
    const expiresAt = computeExpiryIso(newExpirySelect.value);

    btnCreateUser.disabled = true;
    try {
      const res = await apiFetch("/api/admin/users", {
        method: "POST",
        body: { login, password, note, expiresAt }
      });
      btnCreateUser.disabled = false;

      if (!res.ok) {
        createError.textContent = res.data.error || "Ошибка создания аккаунта";
        createError.classList.remove("hidden");
        return;
      }

      const expLabel = expiresAt ? `Действует до: ${formatDate(expiresAt)}\n` : "";
      const message =
        `Доступ к тренажёру ПДД РК:\n` +
        `Сайт: ${getStudentSiteUrl()}\n` +
        `Логин: ${res.data.user.login}\n` +
        `Пароль: ${password}\n` +
        expLabel +
        `(Вход закрепляется за 1 устройством)`;

      createdCredsText.textContent = message;
      createdCredsBox.classList.remove("hidden");

      newLoginInput.value = "";
      newPassInput.value = generateReadablePassword();
      newNoteInput.value = "";

      showToast(`Аккаунт ${res.data.user.login} создан`);
      loadDashboardData();
    } catch (_) {
      btnCreateUser.disabled = false;
      createError.textContent = "Ошибка сети при создании пользователя.";
      createError.classList.remove("hidden");
    }
  });

  btnCopyCreds.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(createdCredsText.textContent);
      showToast("Данные скопированы в буфер обмена");
    } catch {
      showToast("Выделите и скопируйте текст вручную");
    }
  });

  inputUserSearch.addEventListener("input", renderUsersList);

  filterPills.forEach((pill) => {
    pill.addEventListener("click", () => {
      activeFilter = pill.getAttribute("data-filter");
      filterPills.forEach((p) => p.classList.toggle("active", p === pill));
      renderUsersList();
    });
  });

  btnCloseEdit.addEventListener("click", closeEditModal);
  btnCancelEdit.addEventListener("click", closeEditModal);
  editModal.addEventListener("click", (e) => {
    if (e.target === editModal) closeEditModal();
  });

  editForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = Number(editUserId.value);
    const body = { note: editNote.value.trim() };
    const newPass = editPassword.value.trim();
    if (newPass) body.password = newPass;

    if (editExpiry.value === "unlimited") {
      body.expiresAt = null;
    } else if (editExpiry.value !== "keep") {
      body.expiresAt = computeExpiryIso(editExpiry.value);
    }

    const res = await apiFetch(`/api/admin/users/${id}`, {
      method: "PATCH",
      body
    });
    if (res.ok) {
      closeEditModal();
      showToast(newPass ? "Пароль и данные обновлены (старая сессия сброшена)" : "Данные аккаунта обновлены");
      loadDashboardData();
    } else {
      showToast(res.data.error || "Ошибка сохранения");
    }
  });

  // ==================== BOOTSTRAP ====================
  async function init() {
    inputApiUrl.value = guessDefaultApiUrl();
    newPassInput.value = generateReadablePassword();

    const savedToken = localStorage.getItem(STORAGE_TOKEN_KEY);
    const savedApi = localStorage.getItem(STORAGE_API_KEY);
    if (savedToken && savedApi) {
      apiUrl = normalizeUrl(savedApi);
      adminToken = savedToken;
      try {
        const check = await apiFetch("/api/admin/stats");
        if (check.ok) {
          await enterAdminDashboard();
          return;
        }
      } catch (_) {}
      showLogin("");
    }
  }

  init();
})();
