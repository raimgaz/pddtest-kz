(function () {
  "use strict";

  const DEVICE_ID_KEY = "pdd_kz_device_id_v1";
  const AUTH_TOKEN_KEY = "pdd_kz_auth_token_v1";
  const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

  // Allow the short static URL (pddtest-kz.onrender.com) to talk seamlessly to the Node API backend
  const API_BASE =
    window.location.hostname === "pddtest-kz.onrender.com"
      ? "https://pddtest-kz-o677.onrender.com"
      : "";

  let ALL_QUESTIONS = [];
  let currentUser = null;
  let authToken = null;
  let heartbeatTimer = null;

  // ==================== DEVICE IDENTITY (1-DEVICE LOCK) ====================
  function readCookie(name) {
    const match = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
    return match ? decodeURIComponent(match[1]) : "";
  }

  function writeCookie(name, value, days) {
    const maxAge = days * 24 * 60 * 60;
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}; SameSite=Lax`;
  }

  function generateUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "dev-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12) + "-" + Math.random().toString(36).slice(2, 10);
  }

  function getOrCreateDeviceId() {
    let id = "";
    try {
      id = localStorage.getItem(DEVICE_ID_KEY) || "";
    } catch (_) {}
    if (!id) {
      id = readCookie("pdd_device_id") || "";
    }
    if (!id || id.length < 8) {
      id = generateUuid();
    }
    try {
      localStorage.setItem(DEVICE_ID_KEY, id);
    } catch (_) {}
    writeCookie("pdd_device_id", id, 3650);
    return id;
  }

  function detectDeviceLabel() {
    const ua = navigator.userAgent || "";
    let os = "Устройство";
    if (/iPhone/i.test(ua)) os = "iPhone";
    else if (/iPad/i.test(ua)) os = "iPad";
    else if (/Android/i.test(ua)) os = "Android";
    else if (/Windows/i.test(ua)) os = "Windows";
    else if (/Macintosh|Mac OS/i.test(ua)) os = "macOS";
    else if (/Linux/i.test(ua)) os = "Linux";

    let browser = "Браузер";
    if (/YaBrowser/i.test(ua)) browser = "Яндекс.Браузер";
    else if (/Edg\//i.test(ua)) browser = "Edge";
    else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
    else if (/CriOS|Chrome/i.test(ua)) browser = "Chrome";
    else if (/FxiOS|Firefox/i.test(ua)) browser = "Firefox";
    else if (/Safari/i.test(ua)) browser = "Safari";

    return `${os} • ${browser}`;
  }

  const DEVICE_ID = getOrCreateDeviceId();
  const DEVICE_LABEL = detectDeviceLabel();

  // ==================== USER STATS PERSISTENCE ====================
  function getStatsKey() {
    const suffix = currentUser && currentUser.login ? currentUser.login : "guest";
    return `pdd_kz_stats_v2_${suffix}`;
  }

  function loadStats() {
    try {
      const raw = localStorage.getItem(getStatsKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return {
            testsCompleted: Number(parsed.testsCompleted) || 0,
            totalNormalizedScore: Number(parsed.totalNormalizedScore) || 0,
            mistakeIds: Array.isArray(parsed.mistakeIds) ? parsed.mistakeIds : [],
            categoryStats: parsed.categoryStats || {}
          };
        }
      }
    } catch (e) {
      console.warn("Could not read stats:", e);
    }
    return {
      testsCompleted: 0,
      totalNormalizedScore: 0,
      mistakeIds: [],
      categoryStats: {}
    };
  }

  function saveStats() {
    try {
      localStorage.setItem(getStatsKey(), JSON.stringify(appStats));
    } catch (e) {
      console.warn("Could not save stats:", e);
    }
  }

  let appStats = loadStats();

  // ==================== QUIZ SESSION STATE ====================
  let session = {
    mode: "exam",
    lang: "ru",
    questions: [],
    currentIndex: 0,
    userAnswers: {},
    instantFeedback: false,
    autoExpVideo: false,
    videoType: "question",
    timerSeconds: 40 * 60,
    timerInterval: null,
    finished: false
  };

  // ==================== DOM ELEMENTS ====================
  const screenLogin = document.getElementById("screen-login");
  const appTopbar = document.getElementById("app-topbar");
  const screenDashboard = document.getElementById("screen-dashboard");
  const screenTest = document.getElementById("screen-test");
  const screenResults = document.getElementById("screen-results");

  // Login DOM
  const loginForm = document.getElementById("login-form");
  const inputLogin = document.getElementById("input-login");
  const inputPassword = document.getElementById("input-password");
  const btnTogglePass = document.getElementById("btn-toggle-pass");
  const btnLoginSubmit = document.getElementById("btn-login-submit");
  const btnLoginLabel = document.getElementById("btn-login-label");
  const loginErrorBox = document.getElementById("login-error-box");

  // Topbar DOM
  const btnBrandHome = document.getElementById("btn-brand-home");
  const brandSubtitleCount = document.getElementById("brand-subtitle-count");
  const topbarUserLogin = document.getElementById("topbar-user-login");
  const btnLogout = document.getElementById("btn-logout");

  // Dashboard DOM
  const statTestsCompleted = document.getElementById("stat-tests-completed");
  const statAvgScore = document.getElementById("stat-avg-score");
  const statDonutArc = document.getElementById("stat-donut-arc");
  const statPassStatus = document.getElementById("stat-pass-status");
  const adviceListEl = document.getElementById("advice-list");
  const statMistakesCount = document.getElementById("stat-mistakes-count");
  const statMistakesWord = document.getElementById("stat-mistakes-word");
  const btnWorkMistakes = document.getElementById("btn-work-mistakes");

  const selectQuestionSet = document.getElementById("select-question-set");
  const optAllQuestions = document.getElementById("opt-all-questions");
  const optgroupTickets = document.getElementById("optgroup-tickets");
  const optgroupCategories = document.getElementById("optgroup-categories");
  const chkInstantFeedback = document.getElementById("chk-instant-feedback");
  const chkAutoExpVideo = document.getElementById("chk-auto-exp-video");
  const btnStartTest = document.getElementById("btn-start-test");
  const btnResetStats = document.getElementById("btn-reset-stats");
  const btnOpenSearch = document.getElementById("btn-open-search");
  const btnOpenSearchBottom = document.getElementById("btn-open-search-bottom");
  const btnSearchBottomLabel = document.getElementById("btn-search-bottom-label");

  // Test Screen DOM
  const btnBackDashboard = document.getElementById("btn-back-dashboard");
  const langBtns = document.querySelectorAll(".lang-btn");
  const testTimerWrap = document.getElementById("test-timer-wrap");
  const testTimerEl = document.getElementById("test-timer");
  const btnFinishTest = document.getElementById("btn-finish-test");
  const paginationStrip = document.getElementById("pagination-strip");
  const questionCounterSub = document.getElementById("question-counter-sub");
  const questionTopicChip = document.getElementById("question-topic-chip");
  const questionTitleText = document.getElementById("question-title-text");
  const quizVideo = document.getElementById("quiz-video");
  const btnVideoReplay = document.getElementById("btn-video-replay");
  const tabVideoQuestion = document.getElementById("tab-video-question");
  const tabVideoExplanation = document.getElementById("tab-video-explanation");
  const btnToggleExplanationText = document.getElementById("btn-toggle-explanation-text");
  const explanationBox = document.getElementById("explanation-box");
  const explanationCategoryBadge = document.getElementById("explanation-category-badge");
  const explanationQidBadge = document.getElementById("explanation-qid-badge");
  const explanationText = document.getElementById("explanation-text");
  const answersList = document.getElementById("answers-list");
  const btnPrevQ = document.getElementById("btn-prev-q");
  const btnNextQ = document.getElementById("btn-next-q");
  const btnNextQLabel = document.getElementById("btn-next-q-label");
  const btnReportError = document.getElementById("btn-report-error");

  // Results Screen DOM
  const resultsBadge = document.getElementById("results-badge");
  const resultsScoreBig = document.getElementById("results-score-big");
  const resultsSub = document.getElementById("results-sub");
  const btnResultsReview = document.getElementById("btn-results-review");
  const btnResultsMistakes = document.getElementById("btn-results-mistakes");
  const btnResultsHome = document.getElementById("btn-results-home");

  // Search Modal DOM
  const modalSearch = document.getElementById("modal-search");
  const modalSearchTitle = document.getElementById("modal-search-title");
  const btnCloseModal = document.getElementById("btn-close-modal");
  const inputSearchQ = document.getElementById("input-search-q");
  const modalSearchResults = document.getElementById("modal-search-results");

  // ==================== AUTH & API HELPERS ====================
  function showLoginError(msg) {
    if (!msg) {
      loginErrorBox.classList.add("hidden");
      loginErrorBox.textContent = "";
      return;
    }
    loginErrorBox.textContent = msg;
    loginErrorBox.classList.remove("hidden");
  }

  function getAuthHeaders() {
    return {
      Authorization: `Bearer ${authToken || ""}`,
      "X-Device-Id": DEVICE_ID
    };
  }

  async function apiFetch(url, options = {}) {
    const headers = Object.assign(
      { "Content-Type": "application/json" },
      options.auth ? getAuthHeaders() : {},
      options.headers || {}
    );
    const fullUrl = url.startsWith("/") ? `${API_BASE}${url}` : url;
    const resp = await fetch(fullUrl, {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store"
    });
    const data = await resp.json().catch(() => ({}));
    return { ok: resp.ok, status: resp.status, data };
  }

  function showLoginScreen(reasonMessage) {
    stopTimer();
    stopHeartbeat();
    quizVideo.pause();
    quizVideo.removeAttribute("src");
    ALL_QUESTIONS = [];
    currentUser = null;
    authToken = null;
    try {
      localStorage.removeItem(AUTH_TOKEN_KEY);
    } catch (_) {}

    appTopbar.classList.add("hidden");
    screenDashboard.classList.add("hidden");
    screenTest.classList.add("hidden");
    screenResults.classList.add("hidden");
    modalSearch.classList.add("hidden");
    screenLogin.classList.remove("hidden");

    showLoginError(reasonMessage || "");
  }

  async function enterAuthenticatedApp(token, user) {
    authToken = token;
    currentUser = user;
    try {
      localStorage.setItem(AUTH_TOKEN_KEY, token);
    } catch (_) {}

    btnLoginSubmit.disabled = true;
    btnLoginLabel.textContent = "Загрузка базы вопросов...";

    const qRes = await apiFetch("/api/questions", { auth: true });
    btnLoginSubmit.disabled = false;
    btnLoginLabel.textContent = "Войти в тренажёр";

    if (!qRes.ok || !Array.isArray(qRes.data)) {
      showLoginScreen(qRes.data.error || "Не удалось загрузить базу вопросов.");
      return;
    }

    ALL_QUESTIONS = qRes.data;
    appStats = loadStats();

    topbarUserLogin.textContent = currentUser.login;
    updateDynamicQuestionLabels();
    populateTicketsAndCategories();
    renderDashboard();

    screenLogin.classList.add("hidden");
    screenTest.classList.add("hidden");
    screenResults.classList.add("hidden");
    appTopbar.classList.remove("hidden");
    screenDashboard.classList.remove("hidden");
    showLoginError("");

    startHeartbeat();
  }

  function startHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(() => {
      verifyActiveSession();
    }, 30 * 1000);
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  async function verifyActiveSession() {
    if (!authToken) return;
    try {
      const res = await apiFetch("/api/auth/me", { auth: true });
      if (!res.ok && (res.status === 401 || res.status === 403)) {
        showLoginScreen(
          res.data.error || "Сессия завершена. Войдите снова."
        );
      }
    } catch (_) {
      // Transient network hiccup — do not kick user unless server explicitly denies
    }
  }

  async function bootstrapAuth() {
    if (window.location.protocol === "file:") {
      showLoginScreen("Откройте сайт через сервер (http://localhost:3000 или вашу ссылку на Render).");
      return;
    }

    let savedToken = "";
    try {
      savedToken = localStorage.getItem(AUTH_TOKEN_KEY) || "";
    } catch (_) {}

    if (!savedToken) {
      showLoginScreen("");
      return;
    }

    authToken = savedToken;
    btnLoginSubmit.disabled = true;
    btnLoginLabel.textContent = "Проверка доступа...";
    try {
      const res = await apiFetch("/api/auth/me", { auth: true });
      btnLoginSubmit.disabled = false;
      btnLoginLabel.textContent = "Войти в тренажёр";
      if (res.ok && res.data && res.data.user) {
        await enterAuthenticatedApp(savedToken, res.data.user);
        return;
      }
      showLoginScreen(res.status === 401 || res.status === 403 ? "" : res.data.error);
    } catch (_) {
      btnLoginSubmit.disabled = false;
      btnLoginLabel.textContent = "Войти в тренажёр";
      showLoginScreen("Сервер временно недоступен. Попробуйте обновить страницу.");
    }
  }

  // ==================== DYNAMIC LABELS & DROPDOWNS ====================
  function pluralizeQuestions(n) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return "вопрос";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return "вопроса";
    return "вопросов";
  }

  function updateDynamicQuestionLabels() {
    const count = ALL_QUESTIONS.length;
    const formatted = count.toLocaleString("ru-RU");
    const word = pluralizeQuestions(count);

    brandSubtitleCount.textContent = `База СпецЦОН • ${formatted} ${word}`;
    optAllQuestions.textContent = `Все ${formatted} ${word} подряд (полный марафон 1–${count})`;
    btnSearchBottomLabel.textContent = `Справочник (${formatted} ${word})`;
    modalSearchTitle.textContent = `Справочник ПДД РК — Все ${formatted} ${word}`;
  }

  function populateTicketsAndCategories() {
    // 1. Dynamic tickets of 40 questions covering the entire DB
    optgroupTickets.innerHTML = "";
    const total = ALL_QUESTIONS.length;
    const ticketCount = Math.ceil(total / 40);
    for (let t = 1; t <= ticketCount; t++) {
      const start = (t - 1) * 40 + 1;
      const end = Math.min(t * 40, total);
      const opt = document.createElement("option");
      opt.value = `ticket-${t}`;
      opt.textContent = `Билет №${t} (вопросы ${start}–${end})`;
      optgroupTickets.appendChild(opt);
    }

    // 2. Dynamic categories
    const counts = {};
    ALL_QUESTIONS.forEach((q) => {
      const cat = q.category || "Общие положения";
      counts[cat] = (counts[cat] || 0) + 1;
    });

    const sortedCats = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    optgroupCategories.innerHTML = "";
    sortedCats.forEach((cat) => {
      const opt = document.createElement("option");
      opt.value = "cat:" + cat;
      opt.textContent = `${cat} (${counts[cat]} вопр.)`;
      optgroupCategories.appendChild(opt);
    });
  }

  function pluralizeMistakes(n) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return "ошибка";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return "ошибки";
    return "ошибок";
  }

  // ==================== DASHBOARD ====================
  function renderDashboard() {
    statTestsCompleted.textContent = appStats.testsCompleted;

    const avgScore =
      appStats.testsCompleted > 0
        ? Math.round(appStats.totalNormalizedScore / appStats.testsCompleted)
        : 0;
    statAvgScore.textContent = avgScore;

    const circumference = 2 * Math.PI * 36;
    const ratio = Math.min(1, Math.max(0, avgScore / 40));
    const offset = circumference * (1 - ratio);
    statDonutArc.style.strokeDashoffset = offset.toFixed(2);
    statDonutArc.style.stroke = avgScore >= 32 ? "#16a34a" : "#d97706";

    if (appStats.testsCompleted === 0) {
      statPassStatus.textContent = "Решайте билеты для расчёта точности";
    } else if (avgScore >= 32) {
      statPassStatus.textContent = "Уровень выше проходного порога СпецЦОН";
    } else {
      statPassStatus.textContent = "Ниже порога (нужно от 32 из 40)";
    }

    const mistakesCount = appStats.mistakeIds.length;
    statMistakesCount.textContent = mistakesCount;
    statMistakesWord.textContent = pluralizeMistakes(mistakesCount);
    btnWorkMistakes.disabled = mistakesCount === 0;

    renderAdviceList();
  }

  function renderAdviceList() {
    adviceListEl.innerHTML = "";

    const catRates = [];
    for (const [cat, st] of Object.entries(appStats.categoryStats || {})) {
      if (st.attempts > 0 && st.errors > 0) {
        const pct = Math.round((st.errors / st.attempts) * 100);
        if (pct > 0) {
          catRates.push({ cat, pct, errors: st.errors });
        }
      }
    }

    catRates.sort((a, b) => b.pct - a.pct || b.errors - a.errors);

    const defaultAdvices = [
      { cat: "Перевозка грузов", pct: 33 },
      { cat: "Учебная езда", pct: 20 },
      { cat: "Обгон, встречный разъезд", pct: 14 },
      { cat: "Проезд перекрестков", pct: 18 },
      { cat: "Сигналы светофора и регулировщика", pct: 15 },
      { cat: "Дорожные знаки", pct: 12 }
    ];

    const listToShow = catRates.length > 0 ? catRates : defaultAdvices;

    listToShow.forEach((item) => {
      const div = document.createElement("div");
      div.className = "advice-item";
      div.innerHTML = `
        <div class="advice-item-main">
          <div class="advice-item-text">
            Освежите знания по категории «${escapeHtml(item.cat)}», в среднем здесь вы ошибаетесь на ${item.pct}%
          </div>
          <div class="advice-bar-track">
            <div class="advice-bar-fill" style="width: ${Math.min(100, Math.max(8, item.pct))}%"></div>
          </div>
        </div>
        <span class="advice-action-badge">
          <span>Тренировать</span>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M5 12h14"></path>
            <path d="m12 5 7 7-7 7"></path>
          </svg>
        </span>
      `;
      div.addEventListener("click", () => {
        const catQuestions = ALL_QUESTIONS.filter((q) => q.category === item.cat);
        if (catQuestions.length > 0) {
          startCustomQuiz(catQuestions, "training", true, chkAutoExpVideo.checked);
        }
      });
      adviceListEl.appendChild(div);
    });
  }

  function syncModeRadioWithCheckboxes() {
    const selectedMode = getSelectedModeRadio();
    chkInstantFeedback.checked = selectedMode === "training";
  }

  function getSelectedModeRadio() {
    const checked = document.querySelector('input[name="test-mode"]:checked');
    return checked ? checked.value : "exam";
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function buildSelectedQuestionList() {
    const setVal = selectQuestionSet.value;
    if (setVal === "all") {
      return ALL_QUESTIONS.slice();
    }
    if (setVal.startsWith("ticket-")) {
      const ticketNum = parseInt(setVal.replace("ticket-", ""), 10);
      const start = (ticketNum - 1) * 40;
      return ALL_QUESTIONS.slice(start, start + 40);
    }
    if (setVal.startsWith("cat:")) {
      const catName = setVal.slice(4);
      return ALL_QUESTIONS.filter((q) => q.category === catName);
    }
    return shuffleArray(ALL_QUESTIONS).slice(0, 40);
  }

  // ==================== QUIZ ENGINE ====================
  function startCustomQuiz(questionsList, mode, instantFeedback, autoExpVideo) {
    if (!questionsList || questionsList.length === 0) return;

    stopTimer();
    session = {
      mode: mode,
      lang: session.lang || "ru",
      questions: questionsList,
      currentIndex: 0,
      userAnswers: {},
      instantFeedback: Boolean(instantFeedback),
      autoExpVideo: Boolean(autoExpVideo),
      videoType: "question",
      timerSeconds: 40 * 60,
      timerInterval: null,
      finished: false
    };

    screenDashboard.classList.add("hidden");
    screenResults.classList.add("hidden");
    screenTest.classList.remove("hidden");

    btnFinishTest.textContent = mode === "review" ? "К итогам" : "Завершить";

    if (mode === "exam") {
      testTimerWrap.classList.remove("hidden");
      startTimer();
    } else {
      testTimerWrap.classList.add("hidden");
    }

    renderPagination();
    renderCurrentQuestion(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function startTimer() {
    updateTimerDisplay();
    session.timerInterval = setInterval(() => {
      session.timerSeconds--;
      updateTimerDisplay();
      if (session.timerSeconds <= 0) {
        stopTimer();
        finishQuiz();
      }
    }, 1000);
  }

  function stopTimer() {
    if (session.timerInterval) {
      clearInterval(session.timerInterval);
      session.timerInterval = null;
    }
  }

  function updateTimerDisplay() {
    const mins = Math.floor(Math.max(0, session.timerSeconds) / 60);
    const secs = Math.max(0, session.timerSeconds) % 60;
    testTimerEl.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    if (session.timerSeconds < 300) {
      testTimerWrap.classList.add("warning");
    } else {
      testTimerWrap.classList.remove("warning");
    }
  }

  function renderPagination() {
    paginationStrip.innerHTML = "";
    const total = session.questions.length;
    // For marathon mode (1402 questions), render a focused window around currentIndex so DOM stays instant
    const maxPills = 60;
    let startIdx = 0;
    let endIdx = total;
    if (total > maxPills) {
      startIdx = Math.max(0, session.currentIndex - 20);
      endIdx = Math.min(total, startIdx + maxPills);
      if (endIdx - startIdx < maxPills) {
        startIdx = Math.max(0, endIdx - maxPills);
      }
    }

    for (let idx = startIdx; idx < endIdx; idx++) {
      const q = session.questions[idx];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "page-pill";
      btn.textContent = idx + 1;

      if (idx === session.currentIndex) {
        btn.classList.add("current");
      }

      const chosenId = session.userAnswers[idx];
      if (chosenId !== undefined) {
        const showColors =
          session.instantFeedback ||
          session.mode === "training" ||
          session.mode === "mistakes" ||
          session.mode === "review" ||
          session.finished;
        if (showColors) {
          if (chosenId === q.correct_answer_id) {
            btn.classList.add("answered-correct");
          } else {
            btn.classList.add("answered-wrong");
          }
        } else {
          btn.classList.add("answered-neutral");
        }
      }

      btn.addEventListener("click", () => {
        session.currentIndex = idx;
        renderPagination();
        renderCurrentQuestion(true);
      });

      paginationStrip.appendChild(btn);
    }

    const activePill = paginationStrip.querySelector(".page-pill.current");
    if (activePill) {
      activePill.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }
  }

  function getQuestionText(q, lang) {
    if (lang === "kz" && q.text_kz && q.text_kz.trim()) return q.text_kz.trim();
    if (lang === "en" && q.text_en && q.text_en.trim()) return q.text_en.trim();
    return (q.text_ru || "").trim();
  }

  function getAnswerText(ans, lang) {
    if (lang === "kz" && ans.kz && ans.kz.trim()) return ans.kz.trim();
    if (lang === "en" && ans.en && ans.en.trim()) return ans.en.trim();
    return (ans.ru || "").trim();
  }

  function renderCurrentQuestion(resetVideoToQuestion) {
    const q = session.questions[session.currentIndex];
    if (!q) return;

    const total = session.questions.length;
    const curPad = String(session.currentIndex + 1).padStart(2, "0");
    const totPad = String(total).padStart(2, "0");
    questionCounterSub.textContent = `Вопрос ${curPad} / ${totPad}`;
    questionTopicChip.textContent = q.category || "ПДД РК";
    questionTitleText.textContent = getQuestionText(q, session.lang);

    const chosenId = session.userAnswers[session.currentIndex];
    const hasAnswered = chosenId !== undefined;
    const revealCorrectness =
      (hasAnswered && (session.instantFeedback || session.mode === "training" || session.mode === "mistakes")) ||
      session.mode === "review" ||
      session.finished;

    if (resetVideoToQuestion) {
      session.videoType = "question";
      loadQuestionVideo(q, "question");
    }

    explanationCategoryBadge.textContent = q.category || "Пояснение ПДД РК";
    explanationQidBadge.textContent = `Вопрос #${q.id}`;
    explanationText.textContent = (q.explanation_ru || "Пояснение к данному вопросу отсутствует.").trim();

    if (revealCorrectness) {
      explanationBox.classList.remove("hidden");
    } else {
      explanationBox.classList.add("hidden");
    }

    answersList.innerHTML = "";
    q.answers.forEach((ans, idx) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "answer-card";

      const letter = LETTERS[idx] || String(idx + 1);
      const ansText = getAnswerText(ans, session.lang);

      if (hasAnswered) {
        if (revealCorrectness) {
          if (ans.id === q.correct_answer_id) {
            card.classList.add("correct");
          } else if (ans.id === chosenId) {
            card.classList.add("wrong");
          }
        } else if (ans.id === chosenId) {
          card.classList.add("selected-neutral");
        }
      }

      card.innerHTML = `
        <span class="answer-keycap">${letter}</span>
        <span class="answer-text-span">${escapeHtml(ansText)}</span>
      `;

      card.addEventListener("click", () => {
        handleSelectAnswer(ans.id);
      });

      answersList.appendChild(card);
    });

    btnPrevQ.disabled = session.currentIndex === 0;
    if (session.currentIndex === total - 1) {
      btnNextQLabel.textContent = session.mode === "review" ? "К результатам" : "Завершить тест";
    } else {
      btnNextQLabel.textContent = "Следующий вопрос";
    }
  }

  function loadQuestionVideo(q, type) {
    session.videoType = type;
    const tokenParam = authToken ? `?token=${encodeURIComponent(authToken)}` : "";
    const localSrc =
      type === "explanation"
        ? `/pdd_data/videos/${q.id}/explanation.mp4${tokenParam}`
        : `/pdd_data/videos/${q.id}/question.mp4${tokenParam}`;
    const remoteSrc =
      type === "explanation"
        ? q.explanation_video_url
        : q.question_video_url;

    if (type === "explanation") {
      tabVideoQuestion.classList.remove("active");
      tabVideoExplanation.classList.add("active");
    } else {
      tabVideoExplanation.classList.remove("active");
      tabVideoQuestion.classList.add("active");
    }

    const isHostedRemote =
      window.location.protocol.startsWith("http") &&
      !window.location.hostname.includes("localhost") &&
      !window.location.hostname.includes("127.0.0.1");

    quizVideo.onerror = () => {
      if (remoteSrc && quizVideo.src !== remoteSrc) {
        quizVideo.onerror = null;
        quizVideo.src = remoteSrc;
        quizVideo.load();
        quizVideo.play().catch(() => {});
      }
    };

    quizVideo.src = isHostedRemote && remoteSrc ? remoteSrc : localSrc;
    quizVideo.load();
    const playPromise = quizVideo.play();
    if (playPromise !== undefined) {
      playPromise.catch(() => {});
    }
  }

  function handleSelectAnswer(answerId) {
    if (session.mode === "review" || session.finished) return;

    const idx = session.currentIndex;
    const q = session.questions[idx];
    const alreadyAnswered = session.userAnswers[idx] !== undefined;

    if (alreadyAnswered && (session.instantFeedback || session.mode === "training" || session.mode === "mistakes")) {
      return;
    }

    session.userAnswers[idx] = answerId;

    if (!alreadyAnswered) {
      const isCorrect = answerId === q.correct_answer_id;
      const cat = q.category || "Общие положения";
      if (!appStats.categoryStats[cat]) {
        appStats.categoryStats[cat] = { attempts: 0, errors: 0 };
      }
      appStats.categoryStats[cat].attempts += 1;

      if (!isCorrect) {
        appStats.categoryStats[cat].errors += 1;
        if (!appStats.mistakeIds.includes(q.id)) {
          appStats.mistakeIds.push(q.id);
        }
      } else if (session.mode === "mistakes") {
        appStats.mistakeIds = appStats.mistakeIds.filter((id) => id !== q.id);
      }
      saveStats();
    }

    renderPagination();
    renderCurrentQuestion(false);

    if (session.autoExpVideo) {
      loadQuestionVideo(q, "explanation");
    }

    if (!session.instantFeedback && session.mode === "exam") {
      setTimeout(() => {
        if (session.currentIndex < session.questions.length - 1) {
          session.currentIndex += 1;
          renderPagination();
          renderCurrentQuestion(true);
        }
      }, 240);
    }
  }

  function goHome() {
    stopTimer();
    quizVideo.pause();
    screenTest.classList.add("hidden");
    screenResults.classList.add("hidden");
    screenDashboard.classList.remove("hidden");
    renderDashboard();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function finishQuiz() {
    stopTimer();
    quizVideo.pause();

    if (session.mode === "review") {
      showResultsScreen();
      return;
    }

    session.finished = true;

    const total = session.questions.length;
    let correctCount = 0;

    session.questions.forEach((q, idx) => {
      const chosenId = session.userAnswers[idx];
      if (chosenId === q.correct_answer_id) {
        correctCount += 1;
      } else if (chosenId !== undefined) {
        if (!appStats.mistakeIds.includes(q.id)) {
          appStats.mistakeIds.push(q.id);
        }
      }
    });

    const normalizedScore = total > 0 ? Math.round((correctCount / total) * 40) : 0;
    appStats.testsCompleted += 1;
    appStats.totalNormalizedScore += normalizedScore;
    saveStats();

    showResultsScreen(correctCount, total);
  }

  function showResultsScreen(correctCount, total) {
    if (correctCount === undefined || total === undefined) {
      total = session.questions.length;
      correctCount = 0;
      session.questions.forEach((q, idx) => {
        if (session.userAnswers[idx] === q.correct_answer_id) correctCount++;
      });
    }

    screenTest.classList.add("hidden");
    screenDashboard.classList.add("hidden");
    screenResults.classList.remove("hidden");

    const passRatio = total > 0 ? correctCount / total : 0;
    const isPassed = passRatio >= 0.8;

    resultsScoreBig.textContent = `${correctCount} / ${total}`;
    if (isPassed) {
      resultsBadge.className = "results-badge pass";
      resultsBadge.textContent = "Экзамен сдан";
      resultsSub.textContent = `Точность ответов — ${Math.round(passRatio * 100)}%. Проходной порог в СпецЦОНе РК составляет 80% (32 из 40).`;
    } else {
      resultsBadge.className = "results-badge fail";
      resultsBadge.textContent = "Экзамен не сдан";
      resultsSub.textContent = `Точность ответов — ${Math.round(passRatio * 100)}%. Для сдачи в СпецЦОНе РК необходимо минимум 80% (32 из 40). Разберите допущенные ошибки.`;
    }

    btnResultsMistakes.disabled = appStats.mistakeIds.length === 0;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ==================== SEARCH MODAL ====================
  function openSearchModal() {
    if (!currentUser) return;
    modalSearch.classList.remove("hidden");
    inputSearchQ.focus();
    renderSearchResults(inputSearchQ.value);
  }

  function closeSearchModal() {
    modalSearch.classList.add("hidden");
  }

  function renderSearchResults(query) {
    const qStr = (query || "").trim().toLowerCase();
    let matches = ALL_QUESTIONS;

    if (qStr) {
      matches = ALL_QUESTIONS.filter((q) => {
        if (String(q.id) === qStr.replace("#", "")) return true;
        if ((q.text_ru || "").toLowerCase().includes(qStr)) return true;
        if ((q.explanation_ru || "").toLowerCase().includes(qStr)) return true;
        if ((q.category || "").toLowerCase().includes(qStr)) return true;
        return false;
      });
    }

    const slice = matches.slice(0, 50);
    modalSearchResults.innerHTML = "";

    if (slice.length === 0) {
      modalSearchResults.innerHTML = `<div style="text-align:center; color:#64748b; padding:28px;">По вашему запросу вопросов не найдено.</div>`;
      return;
    }

    slice.forEach((q) => {
      const correctAns = q.answers.find((a) => a.id === q.correct_answer_id);
      const item = document.createElement("div");
      item.className = "search-result-item";
      item.innerHTML = `
        <div class="search-result-top">
          <span>Тема: <strong>${escapeHtml(q.category || "ПДД РК")}</strong></span>
          <span>ID #${q.id}</span>
        </div>
        <div class="search-result-q">${escapeHtml(q.text_ru || "")}</div>
        <div class="search-result-ans">Правильный ответ: ${escapeHtml(correctAns ? correctAns.ru : "")}</div>
        <div class="search-result-exp">${escapeHtml(q.explanation_ru || "")}</div>
        <div style="margin-top:12px;">
          <button type="button" class="btn-video-tab active" data-open-qid="${q.id}">Открыть вопрос с 3D-видео →</button>
        </div>
      `;
      const btnOpen = item.querySelector("[data-open-qid]");
      btnOpen.addEventListener("click", () => {
        closeSearchModal();
        startCustomQuiz([q], "training", true, false);
      });
      modalSearchResults.appendChild(item);
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ==================== EVENT LISTENERS ====================
  function bindEvents() {
    // Login Form
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      showLoginError("");
      const login = inputLogin.value.trim();
      const password = inputPassword.value;
      if (!login || !password) {
        showLoginError("Введите логин и пароль.");
        return;
      }

      btnLoginSubmit.disabled = true;
      btnLoginLabel.textContent = "Вход...";

      try {
        const res = await apiFetch("/api/auth/login", {
          method: "POST",
          body: {
            login,
            password,
            deviceId: DEVICE_ID,
            deviceLabel: DEVICE_LABEL
          }
        });
        if (!res.ok) {
          btnLoginSubmit.disabled = false;
          btnLoginLabel.textContent = "Войти в тренажёр";
          showLoginError(res.data.error || "Ошибка входа.");
          return;
        }
        inputPassword.value = "";
        await enterAuthenticatedApp(res.data.token, res.data.user);
      } catch (_) {
        btnLoginSubmit.disabled = false;
        btnLoginLabel.textContent = "Войти в тренажёр";
        showLoginError("Не удалось подключиться к серверу. Проверьте интернет.");
      }
    });

    btnTogglePass.addEventListener("click", () => {
      const isPass = inputPassword.type === "password";
      inputPassword.type = isPass ? "text" : "password";
    });

    btnLogout.addEventListener("click", async () => {
      if (authToken) {
        await apiFetch("/api/auth/logout", { method: "POST", auth: true }).catch(() => {});
      }
      showLoginScreen("");
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && authToken) {
        verifyActiveSession();
      }
    });

    document.querySelectorAll('input[name="test-mode"]').forEach((radio) => {
      radio.addEventListener("change", syncModeRadioWithCheckboxes);
    });

    btnBrandHome.addEventListener("click", goHome);
    btnBackDashboard.addEventListener("click", goHome);

    btnStartTest.addEventListener("click", () => {
      const mode = getSelectedModeRadio();
      const questions = buildSelectedQuestionList();
      const instant = chkInstantFeedback.checked || mode === "training";
      const autoExp = chkAutoExpVideo.checked;
      startCustomQuiz(questions, mode, instant, autoExp);
    });

    btnWorkMistakes.addEventListener("click", () => {
      const mistakeQuestions = ALL_QUESTIONS.filter((q) => appStats.mistakeIds.includes(q.id));
      if (mistakeQuestions.length > 0) {
        startCustomQuiz(mistakeQuestions, "mistakes", true, chkAutoExpVideo.checked);
      }
    });

    btnResetStats.addEventListener("click", () => {
      if (confirm("Сбросить статистику пройденных тестов и список ошибок?")) {
        appStats = {
          testsCompleted: 0,
          totalNormalizedScore: 0,
          mistakeIds: [],
          categoryStats: {}
        };
        saveStats();
        renderDashboard();
      }
    });

    langBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const lang = btn.getAttribute("data-lang");
        session.lang = lang;
        langBtns.forEach((b) => b.classList.toggle("active", b === btn));
        renderCurrentQuestion(false);
      });
    });

    btnFinishTest.addEventListener("click", () => {
      if (session.mode === "review") {
        showResultsScreen();
        return;
      }
      finishQuiz();
    });

    btnVideoReplay.addEventListener("click", () => {
      quizVideo.currentTime = 0;
      quizVideo.play().catch(() => {});
    });

    quizVideo.addEventListener("click", () => {
      if (quizVideo.paused) {
        quizVideo.play().catch(() => {});
      } else {
        quizVideo.pause();
      }
    });

    tabVideoQuestion.addEventListener("click", () => {
      const q = session.questions[session.currentIndex];
      if (q) loadQuestionVideo(q, "question");
    });

    tabVideoExplanation.addEventListener("click", () => {
      const q = session.questions[session.currentIndex];
      if (q) {
        loadQuestionVideo(q, "explanation");
        explanationBox.classList.remove("hidden");
      }
    });

    btnToggleExplanationText.addEventListener("click", () => {
      explanationBox.classList.toggle("hidden");
    });

    btnPrevQ.addEventListener("click", () => {
      if (session.currentIndex > 0) {
        session.currentIndex -= 1;
        renderPagination();
        renderCurrentQuestion(true);
      }
    });

    btnNextQ.addEventListener("click", () => {
      if (session.currentIndex < session.questions.length - 1) {
        session.currentIndex += 1;
        renderPagination();
        renderCurrentQuestion(true);
      } else {
        finishQuiz();
      }
    });

    btnReportError.addEventListener("click", () => {
      const q = session.questions[session.currentIndex];
      if (!q) return;
      explanationBox.classList.remove("hidden");
      if (!appStats.mistakeIds.includes(q.id)) {
        appStats.mistakeIds.push(q.id);
        saveStats();
      }
      explanationBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });

    btnResultsReview.addEventListener("click", () => {
      session.mode = "review";
      session.currentIndex = 0;
      screenResults.classList.add("hidden");
      screenTest.classList.remove("hidden");
      testTimerWrap.classList.add("hidden");
      btnFinishTest.textContent = "К итогам";
      renderPagination();
      renderCurrentQuestion(true);
    });

    btnResultsMistakes.addEventListener("click", () => {
      const mistakeQuestions = ALL_QUESTIONS.filter((q) => appStats.mistakeIds.includes(q.id));
      if (mistakeQuestions.length > 0) {
        startCustomQuiz(mistakeQuestions, "mistakes", true, chkAutoExpVideo.checked);
      }
    });

    btnResultsHome.addEventListener("click", goHome);

    btnOpenSearch.addEventListener("click", openSearchModal);
    btnOpenSearchBottom.addEventListener("click", openSearchModal);
    btnCloseModal.addEventListener("click", closeSearchModal);
    modalSearch.addEventListener("click", (e) => {
      if (e.target === modalSearch) closeSearchModal();
    });
    inputSearchQ.addEventListener("input", () => {
      renderSearchResults(inputSearchQ.value);
    });

    window.addEventListener("keydown", (e) => {
      if (!currentUser) return;

      if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K" || e.key === "л" || e.key === "Л")) {
        e.preventDefault();
        openSearchModal();
        return;
      }

      if (e.key === "Escape" && !modalSearch.classList.contains("hidden")) {
        closeSearchModal();
        return;
      }

      if (screenTest.classList.contains("hidden") || !modalSearch.classList.contains("hidden")) {
        return;
      }

      const q = session.questions[session.currentIndex];
      if (!q) return;

      if (e.key === "ArrowRight") {
        e.preventDefault();
        btnNextQ.click();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        btnPrevQ.click();
      } else if (e.key === "r" || e.key === "R" || e.key === "к" || e.key === "К") {
        btnVideoReplay.click();
      } else if (e.key >= "1" && e.key <= "8") {
        const idx = parseInt(e.key, 10) - 1;
        if (q.answers[idx]) {
          handleSelectAnswer(q.answers[idx].id);
        }
      }
    });
  }

  bindEvents();
  syncModeRadioWithCheckboxes();
  bootstrapAuth();
})();
