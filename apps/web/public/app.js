/**
 * LoveFace Web (demo) — клиент демо-стенда.
 *
 * Все запросы идут на тот же origin (/api/v1/...), сервер проксирует к API,
 * поэтому ссылка работает из браузера пользователя без доступа к localhost.
 * Фото API отдаёт только с Bearer и с no-store — поэтому грузим через fetch
 * и показываем как blob URL.
 */
const API = "/api/v1";

const state = {
  accessToken: sessionStorage.getItem("lf.access") ?? null,
  refreshToken: sessionStorage.getItem("lf.refresh") ?? null,
  me: null,
  catalogs: null,
  tab: "feed",
  feed: [],
  feedCursor: null,
  feedMeta: null,
  chat: null,
  privacy: null,
  verification: null,
  photoCache: new Map(),
};

/* ---------------- утилиты ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const appEl = $("#app");
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2600);
}

const ICON = {
  heart: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.6-9.3-9A5.2 5.2 0 0 1 12 6.6 5.2 5.2 0 0 1 21.3 12c-1.8 4.4-9.3 9-9.3 9z"/></svg>`,
  heartLine: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7.5-4.6-9.3-9A5.2 5.2 0 0 1 12 6.6 5.2 5.2 0 0 1 21.3 12c-1.8 4.4-9.3 9-9.3 9z"/></svg>`,
  x: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  star: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3.6l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.8l5.9-.9z"/></svg>`,
  chat: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M21 12a8.5 8.5 0 0 1-12.4 7.6L4 21l1.5-4.4A8.5 8.5 0 1 1 21 12z"/></svg>`,
  user: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>`,
  bell: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M18 15.5V11a6 6 0 1 0-12 0v4.5L4 18h16z"/><path d="M10 21h4"/></svg>`,
  back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>`,
  verified: `<svg class="verified" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#3b82f6"/><path d="M7.5 12.4l3 3 6-6.2" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  send: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3.4 20.4l17.4-8.4L3.4 3.6l.1 6.6L15 12 3.5 13.8z"/></svg>`,
  logout: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4M6 12h9"/></svg>`,
  menu: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>`,
};

function timeAgo(iso) {
  if (!iso) return "";
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "только что";
  if (diff < 3600) return `${Math.floor(diff / 60)} мин`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} ч`;
  return new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}
const clock = (iso) => new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });

/* ---------------- API-клиент ---------------- */

class ApiError extends Error {
  constructor(status, code, message, retryAfter) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

async function rawRequest(path, { method = "GET", body, auth = true, isForm = false } = {}) {
  const headers = {};
  if (auth && state.accessToken) headers.authorization = `Bearer ${state.accessToken}`;
  let payload = body;
  if (body && !isForm) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${API}${path}`, { method, headers, body: payload });
  if (res.status === 401 && auth && state.refreshToken) {
    const ok = await refreshTokens();
    if (ok) return rawRequest(path, { method, body, auth, isForm });
  }
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) {
    if (!res.ok) throw new ApiError(res.status, "HTTP", `Ошибка ${res.status}`);
    return res;
  }
  const json = await res.json();
  if (!res.ok || json.success === false) {
    const err = json.error ?? {};
    throw new ApiError(res.status, err.code ?? "ERROR", err.message ?? "Что-то пошло не так");
  }
  return json.data;
}

async function refreshTokens() {
  try {
    const res = await fetch(`${API}/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refreshToken: state.refreshToken }),
    });
    const json = await res.json();
    if (!res.ok || !json?.data?.tokens) return false;
    setTokens(json.data.tokens);
    return true;
  } catch {
    return false;
  }
}

function setTokens(tokens) {
  state.accessToken = tokens.accessToken;
  state.refreshToken = tokens.refreshToken;
  sessionStorage.setItem("lf.access", tokens.accessToken);
  sessionStorage.setItem("lf.refresh", tokens.refreshToken);
}

function clearSession() {
  state.accessToken = null;
  state.refreshToken = null;
  state.me = null;
  state.chat = null;
  sessionStorage.removeItem("lf.access");
  sessionStorage.removeItem("lf.refresh");
  for (const url of state.photoCache.values()) URL.revokeObjectURL(url);
  state.photoCache.clear();
}

/** Фото/самозагрузка: Bearer + blob URL (API отдаёт no-store и не пускает анонимов). */
async function photoUrl(id) {
  if (!id) return null;
  if (state.photoCache.has(id)) return state.photoCache.get(id);
  try {
    const res = await fetch(`${API}/media/photo/${id}`, {
      headers: { authorization: `Bearer ${state.accessToken}` },
    });
    if (!res.ok) return null;
    const url = URL.createObjectURL(await res.blob());
    state.photoCache.set(id, url);
    return url;
  } catch {
    return null;
  }
}

/** Проставляет в <img data-photo="id"> blob-URL после вставки разметки. */
async function hydratePhotos(root = document) {
  const nodes = [...root.querySelectorAll("img[data-photo]")];
  await Promise.all(
    nodes.map(async (img) => {
      const url = await photoUrl(img.dataset.photo);
      if (url) {
        img.src = url;
        img.removeAttribute("data-photo");
      } else {
        img.replaceWith(placeholder(img.dataset.photo));
      }
    }),
  );
}

function placeholder(seed) {
  const div = document.createElement("div");
  div.className = "avatar-sm";
  div.style.display = "grid";
  div.style.placeItems = "center";
  div.style.background = "linear-gradient(135deg,#2a2f3b,#3b2a3f)";
  div.style.color = "#8b93a3";
  div.textContent = "🙂";
  return div;
}

/* ---------------- вход ---------------- */

function renderAuth(errorText = "") {
  appEl.innerHTML = `
    <div class="auth">
      <div class="brand">
        <div class="brand-mark">${ICON.heart.replace('fill="currentColor"', 'fill="#fff"')}</div>
        <h1>LoveFace</h1>
        <p>Знакомства 18+. На этом стенде людей выдуманные, а всё остальное — по-настоящему.</p>
      </div>
      ${errorText ? `<div class="error">${esc(errorText)}</div>` : ""}
      <div class="auth-tabs">
        <button class="auth-tab active" data-auth-tab="login">Вход</button>
        <button class="auth-tab" data-auth-tab="register">Регистрация</button>
      </div>
      <div id="auth-pane"></div>
      <p class="hint" style="text-align:center">
        Хотите просто посмотреть? Слева демо-кнопка — без регистрации.
      </p>
    </div>`;

  const renderLoginPane = () => {
    $("#auth-pane").innerHTML = `
      <form class="card" id="login-form">
        <div class="field">
          <label for="email">Эл. почта</label>
          <input class="input" id="email" type="email" value="demo@loveface.test" autocomplete="username" required />
        </div>
        <div class="field">
          <label for="password">Пароль</label>
          <input class="input" id="password" type="password" value="DemoPass123!" autocomplete="current-password" required />
        </div>
        <button class="btn btn-primary btn-wide" type="submit">Войти</button>
      </form>
      <div class="demo-box" style="margin-top:12px">
        <div>
          <div style="font-weight:650">Демо-аккаунт</div>
          <div class="hint">demo@loveface.test</div>
        </div>
        <button class="btn btn-ghost" id="quick-login">Войти как демо</button>
      </div>`;
    $("#login-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      await login($("#email").value.trim(), $("#password").value);
    });
    $("#quick-login").addEventListener("click", () => login("demo@loveface.test", "DemoPass123!"));
  };

  const renderRegisterPane = () => {
    $("#auth-pane").innerHTML = `
      <form class="card" id="register-form">
        <div class="field">
          <label for="reg-email">Эл. почта</label>
          <input class="input" id="reg-email" type="email" placeholder="you@example.com" autocomplete="username" required />
        </div>
        <div class="field">
          <label for="reg-password">Пароль (от 8 символов)</label>
          <input class="input" id="reg-password" type="password" minlength="8" autocomplete="new-password" required />
        </div>
        <div class="field">
          <label for="reg-phone">Телефон</label>
          <div style="display:flex;gap:8px">
            <input class="input" id="reg-phone" type="tel" placeholder="+79990000000" autocomplete="tel" required />
            <button class="btn btn-ghost" type="button" id="reg-send-code" style="white-space:nowrap">Получить код</button>
          </div>
        </div>
        <div class="field">
          <label for="reg-code">Код из SMS</label>
          <input class="input" id="reg-code" inputmode="numeric" placeholder="6 цифр" maxlength="6" required />
          <div class="hint" id="reg-code-hint"></div>
        </div>
        <div class="field">
          <label for="reg-birth">Дата рождения (18+)</label>
          <input class="input" id="reg-birth" type="date" required />
        </div>
        <button class="btn btn-primary btn-wide" type="submit">Создать аккаунт</button>
      </form>
      <p class="hint" style="margin-top:10px">
        Дальше заполните анкету, добавьте фото и опубликуйте — так же, как в приложении.
      </p>`;
    $("#reg-send-code").addEventListener("click", async () => {
      const phone = $("#reg-phone").value.trim();
      if (!phone) return toast("Введите телефон");
      try {
        const result = await rawRequest("/auth/phone/request-code", {
          method: "POST",
          body: { phone, purpose: "REGISTRATION" },
          auth: false,
        });
        // Демо-стенд работает с dev-адаптером SMS: код приходит в ответе, реальная SMS не уходит.
        $("#reg-code-hint").textContent = result.devCode
          ? `Демо-стенд: SMS не отправляется, код — ${result.devCode}`
          : "Код отправлен";
        if (result.devCode) $("#reg-code").value = result.devCode;
      } catch (error) {
        toast(error.code === "RATE_LIMITED" ? "Код уже отправлен недавно, подождите" : error.message);
      }
    });
    $("#register-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = $("#register-form button[type=submit]");
      submit.disabled = true;
      submit.textContent = "Создаём…";
      try {
        const result = await rawRequest("/auth/register/email", {
          method: "POST",
          auth: false,
          body: {
            email: $("#reg-email").value.trim(),
            password: $("#reg-password").value,
            phone: $("#reg-phone").value.trim(),
            phoneCode: $("#reg-code").value.trim(),
            birthDate: $("#reg-birth").value,
          },
        });
        setTokens(result.tokens);
        await boot();
      } catch (error) {
        toast(error.message);
        submit.disabled = false;
        submit.textContent = "Создать аккаунт";
      }
    });
  };

  for (const tab of appEl.querySelectorAll(".auth-tab")) {
    tab.addEventListener("click", () => {
      for (const other of appEl.querySelectorAll(".auth-tab")) other.classList.toggle("active", other === tab);
      if (tab.dataset.authTab === "login") renderLoginPane();
      else renderRegisterPane();
    });
  }
  renderLoginPane();
}

async function login(email, password) {
  const submit = $("#login-form button[type=submit]");
  if (submit) {
    submit.disabled = true;
    submit.textContent = "Входим…";
  }
  try {
    const data = await rawRequest("/auth/login/email", { method: "POST", body: { email, password }, auth: false });
    setTokens(data.tokens);
    await boot();
  } catch (error) {
    renderAuth(
      error.code === "RATE_LIMITED"
        ? "Слишком много попыток. Подождите минуту и попробуйте снова."
        : error.message,
    );
  }
}

/* ---------------- каркас приложения ---------------- */

async function boot() {
  try {
    await loadCatalogs();
    await loadMe();
  } catch (error) {
    // Новый аккаунт после регистрации ещё без анкеты — это не ошибка сессии.
    if (error.status === 404) {
      renderShell({ hideTabs: true });
      renderOnboardingProfile();
      return;
    }
    clearSession();
    renderAuth(error.status === 401 ? "Сессия истекла, войдите заново." : error.message);
    return;
  }
  renderShell();
  switchTab("feed");
}

/** Первый вход без анкеты: показываем форму создания профиля прямо в приложении. */
function renderOnboardingProfile() {
  state.tab = "onboarding";
  const screen = $("#screen");
  screen.innerHTML = `
    <div class="card" style="margin-top:10px">
      <h2 style="margin:0 0 6px;font-size:22px">Заполните анкету</h2>
      <p class="hint" style="margin:0 0 14px">Это займёт минуту. Фото добавим на следующем шаге.</p>
      <div class="field"><label>Кто вы</label>
        <div class="interest-grid">
          <button class="tag" data-gender="MALE">Парень</button>
          <button class="tag" data-gender="FEMALE">Девушка</button>
        </div>
      </div>
      <div class="field"><label for="on-name">Имя</label>
        <input class="input" id="on-name" maxlength="40" placeholder="Как вас зовут" /></div>
      <div class="field"><label for="on-city">Город</label>
        <input class="input" id="on-city" maxlength="100" value="Москва" /></div>
      <div class="field"><label for="on-bio">О себе</label>
        <textarea class="input" id="on-bio" maxlength="500" placeholder="Пара слов о себе"></textarea></div>
      <button class="btn btn-primary btn-wide" id="on-save">Далее: фото и публикация</button>
    </div>`;
  let gender = null;
  for (const btn of screen.querySelectorAll("[data-gender]")) {
    btn.addEventListener("click", () => {
      screen.querySelectorAll("[data-gender]").forEach((other) => other.classList.remove("on"));
      btn.classList.add("on");
      gender = btn.dataset.gender;
    });
  }
  $("#on-save").addEventListener("click", async () => {
    const name = $("#on-name").value.trim();
    if (!gender) return toast("Выберите, кто вы");
    if (name.length < 2) return toast("Введите имя (от 2 символов)");
    try {
      await rawRequest("/profiles/me", {
        method: "PATCH",
        body: {
          gender,
          displayName: name,
          cityName: $("#on-city").value.trim() || null,
          bio: $("#on-bio").value.trim() || null,
        },
      });
      await loadMe();
      renderShell();
      renderProfile();
      openPublishSheet();
    } catch (error) {
      toast(error.message);
    }
  });
}

async function loadMe() {
  const data = await rawRequest("/profiles/me");
  state.me = { ...data.profile, interestCodes: data.interestCodes ?? [], goals: data.goals ?? [] };
  return state.me;
}

async function loadCatalogs() {
  if (state.catalogs) return state.catalogs;
  state.catalogs = await rawRequest("/profiles/catalogs");
  return state.catalogs;
}

function renderShell({ hideTabs = false } = {}) {
  appEl.innerHTML = `
    <header class="topbar">
      <div class="topbar-logo"><span class="dot">${ICON.heart.replace('fill="currentColor"', 'fill="#fff"')}</span>LoveFace</div>
      <div class="topbar-actions">
        <button class="icon-btn" id="notif-btn" aria-label="Уведомления">${ICON.bell}<span class="badge" id="notif-badge" hidden>0</span></button>
        <button class="icon-btn" id="menu-btn" aria-label="Меню">${ICON.menu}</button>
      </div>
    </header>
    <main class="screen" id="screen"></main>
    ${hideTabs ? "" : `<nav class="tabbar">
      <button class="tab" data-tab="feed">${ICON.heartLine}<span>Поиск</span></button>
      <button class="tab" data-tab="likes">${ICON.star}<span>Симпатии</span><span class="badge" id="likes-badge" hidden>0</span></button>
      <button class="tab" data-tab="chats">${ICON.chat}<span>Чаты</span><span class="badge" id="chats-badge" hidden>0</span></button>
      <button class="tab" data-tab="profile">${ICON.user}<span>Профиль</span></button>
    </nav>`}`;

  for (const btn of appEl.querySelectorAll(".tab")) {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  }
  $("#notif-btn").addEventListener("click", showNotifications);
  $("#menu-btn").addEventListener("click", showMenu);
  refreshBadges();
}

function switchTab(tab) {
  state.tab = tab;
  state.chat = null;
  for (const btn of appEl.querySelectorAll(".tab")) btn.classList.toggle("active", btn.dataset.tab === tab);
  const screen = $("#screen");
  screen.scrollTop = 0;
  if (tab === "feed") renderFeed();
  if (tab === "likes") renderLikes();
  if (tab === "chats") renderChats();
  if (tab === "profile") {
    if (!state.me) return renderOnboardingProfile();
    renderProfile();
  }
}

async function refreshBadges() {
  // Пока анкеты нет (онбординг нового аккаунта) счётчики недоступны — не шумим 400-ми.
  if (!state.me) return;
  try {
    const [counters, unread, chats] = await Promise.all([
      rawRequest("/likes/counters"),
      rawRequest("/notifications/unread-counts"),
      rawRequest("/chats"),
    ]);
    setBadge("#likes-badge", counters.incoming);
    setBadge("#notif-badge", unread.total);
    const chatUnread = chats.reduce((sum, c) => sum + (c.unreadCount ?? 0), 0);
    setBadge("#chats-badge", chatUnread);
  } catch {
    /* бейджи не критичны */
  }
}

function setBadge(sel, count) {
  const el = $(sel);
  if (!el) return;
  el.hidden = !count;
  el.textContent = count > 99 ? "99+" : String(count ?? "");
}

/* ---------------- лента ---------------- */

async function renderFeed(append = false) {
  const screen = $("#screen");
  if (!append) {
    screen.innerHTML = `
      <div class="stack" id="feed-stack">
        <div class="skeleton" style="aspect-ratio:3/4"></div>
      </div>
      <div id="feed-tail"></div>`;
  }
  try {
    const query = new URLSearchParams({ limit: "10" });
    if (state.feedCursor) query.set("cursor", state.feedCursor);
    const data = await rawRequest(`/discovery/feed?${query}`);
    if (!append) state.feed = [];
    state.feed.push(...data.items);
    state.feedCursor = data.nextCursor;
    state.feedMeta = data;
    renderFeedCards();
  } catch (error) {
    screen.innerHTML = `<div class="empty"><strong>Не удалось загрузить ленту</strong><span>${esc(error.message)}</span>
      <button class="btn btn-ghost" onclick="location.reload()">Повторить</button></div>`;
  }
}

function renderFeedCards() {
  const stack = $("#feed-stack");
  if (!stack) return;
  if (!state.feed.length) {
    stack.innerHTML = `<div class="empty">
      <strong>Анкеты закончились</strong>
      <span>Вы посмотрели всех в радиусе. Вернитесь позже или измените фильтры.</span>
      <button class="btn btn-ghost" id="feed-restore">Вернуть пропущенных</button>
    </div>`;
    $("#feed-restore")?.addEventListener("click", async () => {
      try {
        await rawRequest("/discovery/skips/restore", { method: "POST", body: {} });
        state.feedCursor = null;
        renderFeed();
        toast("Пропущенные вернулись в ленту");
      } catch (error) {
        toast(error.message);
      }
    });
    return;
  }
  stack.innerHTML = state.feed
    .map((item, index) => {
      const photos = item.photoIds?.length ? item.photoIds : item.mainPhotoId ? [item.mainPhotoId] : [];
      return `
      <article class="person-card" data-index="${index}">
        <div class="person-photo">
          ${
            photos.length
              ? `<img alt="${esc(item.displayName)}" data-photo="${photos[0]}" data-photos="${photos.join(",")}" data-photo-index="0" />`
              : `<div style="height:100%;display:grid;place-items:center;font-size:44px">🙂</div>`
          }
          ${
            photos.length > 1
              ? `<div class="photo-nav"><button data-nav="-1" aria-label="Назад">‹</button><button data-nav="1" aria-label="Вперёд">›</button></div>
                 <div class="photo-dots">${photos.map((_, i) => `<span class="${i === 0 ? "on" : ""}"></span>`).join("")}</div>`
              : ""
          }
          <div class="person-gradient"></div>
          <div class="person-info">
            <h2 class="person-name">${esc(item.displayName)}, <span class="age">${item.age}</span>
              ${item.isVerified ? ICON.verified : ""}</h2>
            <div class="person-meta">
              ${item.isOnline ? '<span class="online-dot"></span>' : ""}
              <span>${esc(item.cityName ?? "Город не указан")}</span>
              ${item.distanceKm != null ? `<span>· ${item.distanceKm} км</span>` : ""}
              ${item.work ? `<span>· ${esc(item.work)}</span>` : ""}
            </div>
            ${item.bio ? `<p class="person-bio">${esc(item.bio)}</p>` : ""}
            <div class="chips">
              ${(item.interests ?? []).slice(0, 4).map((code) => `<span class="chip">${esc(catalogName("interests", code))}</span>`).join("")}
              ${(item.goals ?? []).slice(0, 2).map((code) => `<span class="chip">${esc(catalogName("goals", code))}</span>`).join("")}
            </div>
            <div class="card-actions">
              <button class="round-action" data-act="skip" aria-label="Пропустить">${ICON.x}</button>
              <button class="round-action star" data-act="favorite" aria-label="В избранное">${ICON.star}</button>
              <button class="round-action like" data-act="like" aria-label="Нравится">${ICON.heart}</button>
            </div>
          </div>
        </div>
      </article>`;
    })
    .join("");
  hydratePhotos(stack);
  attachCardEvents(stack);

  const tail = $("#feed-tail");
  if (tail) {
    tail.innerHTML = state.feedCursor
      ? `<div style="text-align:center;padding:18px 0"><button class="btn btn-ghost" id="more-btn">Показать ещё</button></div>`
      : `<div class="hint" style="text-align:center;padding:18px 0">Это все анкеты в подборке</div>`;
    $("#more-btn")?.addEventListener("click", () => renderFeed(true));
  }
}

function attachCardEvents(root) {
  for (const card of root.querySelectorAll(".person-card")) {
    const item = state.feed[Number(card.dataset.index)];
    const img = card.querySelector("img[data-photo], img[src]");
    card.querySelectorAll("[data-nav]").forEach((btn) =>
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (!img) return;
        const photos = (img.dataset.photos ?? "").split(",").filter(Boolean);
        let index = Number(img.dataset.photoIndex ?? 0) + Number(btn.dataset.nav);
        index = (index + photos.length) % photos.length;
        img.dataset.photoIndex = String(index);
        photoUrl(photos[index]).then((url) => url && (img.src = url));
        card.querySelectorAll(".photo-dots span").forEach((dot, i) => dot.classList.toggle("on", i === index));
      }),
    );
    card.querySelector("[data-act=like]")?.addEventListener("click", () => actLike(item, card));
    card.querySelector("[data-act=skip]")?.addEventListener("click", () => actSkip(item, card));
    card.querySelector("[data-act=favorite]")?.addEventListener("click", () => actFavorite(item, card));
  }
}

async function actLike(item, card) {
  try {
    const result = await rawRequest("/likes", {
      method: "POST",
      body: { targetProfileId: item.profileId },
    });
    if (result.matched) {
      toast(`Взаимно! Открываем чат с ${item.displayName}`);
      await refreshBadges();
      setTimeout(() => openChatById(result.chatId), 500);
      return;
    }
    toast("Лайк отправлен");
    removeCard(card, item);
    refreshBadges();
  } catch (error) {
    toast(error.message);
  }
}

async function actSkip(item, card) {
  try {
    await rawRequest("/discovery/skip", { method: "POST", body: { targetProfileId: item.profileId } });
    removeCard(card, item);
  } catch (error) {
    toast(error.message);
  }
}

async function actFavorite(item, card) {
  try {
    await rawRequest("/favorites", { method: "POST", body: { profileId: item.profileId } });
    toast(`${item.displayName} в избранном`);
    card.querySelector(".round-action.star")?.classList.add("on");
  } catch (error) {
    toast(error.code === "CONFLICT" ? "Уже в избранном" : error.message);
  }
}

function removeCard(card, item) {
  state.feed = state.feed.filter((x) => x.profileId !== item.profileId);
  card.style.transition = "opacity .18s, transform .18s";
  card.style.opacity = "0";
  card.style.transform = "scale(.97)";
  setTimeout(() => {
    card.remove();
    if (!state.feed.length) renderFeedCards();
    else reindexCards();
  }, 180);
}

function reindexCards() {
  const stack = $("#feed-stack");
  [...stack.querySelectorAll(".person-card")].forEach((card, index) => {
    card.dataset.index = String(index);
  });
  attachCardEvents(stack);
}

/* ---------------- симпатии ---------------- */

async function renderLikes() {
  const screen = $("#screen");
  screen.innerHTML = `
    <h2 class="section-title">Кому понравился я</h2><div class="list" id="likes-in"></div>
    <h2 class="section-title">Взаимные</h2><div class="list" id="likes-mutual"></div>
    <h2 class="section-title">Я лайкнул</h2><div class="list" id="likes-out"></div>`;
  try {
    const [incoming, mutual, outgoing] = await Promise.all([
      rawRequest("/likes/incoming"),
      rawRequest("/likes/mutual"),
      rawRequest("/likes/outgoing"),
    ]);
    $("#likes-in").innerHTML = incoming.items.length
      ? incoming.items.map(incomingRow).join("")
      : `<div class="hint">Пока никто не лайкнул. Это нормально — заполните профиль и фото.</div>`;
    $("#likes-mutual").innerHTML = mutual.items.length
      ? mutual.items.map(mutualRow).join("")
      : `<div class="hint">Взаимных пока нет. Лайкните кого-нибудь в «Поиске».</div>`;
    $("#likes-out").innerHTML = outgoing.items.length
      ? outgoing.items.map(outgoingRow).join("")
      : `<div class="hint">Вы ещё не лайкали.</div>`;
    hydratePhotos(screen);

    for (const btn of screen.querySelectorAll("[data-accept]")) {
      btn.addEventListener("click", async () => {
        const likeId = btn.dataset.accept;
        btn.disabled = true;
        try {
          const result = await rawRequest("/likes", {
            method: "POST",
            body: { targetProfileId: btn.dataset.profile },
          });
          toast(result.matched ? "Взаимно! Чат открыт" : "Лайк отправлен");
          if (result.matched) openChatById(result.chatId);
          else renderLikes();
        } catch (error) {
          toast(error.message);
          btn.disabled = false;
        }
      });
    }
    for (const btn of screen.querySelectorAll("[data-decline]")) {
      btn.addEventListener("click", async () => {
        try {
          await rawRequest("/likes/decline", { method: "POST", body: { likeId: btn.dataset.decline } });
          btn.closest(".row").remove();
          toast("Симпатия скрыта");
        } catch (error) {
          toast(error.message);
        }
      });
    }
    for (const btn of screen.querySelectorAll("[data-cancel]")) {
      btn.addEventListener("click", async () => {
        try {
          await rawRequest("/likes/cancel", { method: "POST", body: { likeId: btn.dataset.cancel } });
          btn.closest(".row").remove();
        } catch (error) {
          toast(error.message);
        }
      });
    }
    for (const btn of screen.querySelectorAll("[data-chat]")) {
      btn.addEventListener("click", () => openPeerChat(btn.dataset.chat));
    }
  } catch (error) {
    screen.innerHTML = `<div class="error">${esc(error.message)}</div>`;
  }
}

function personRow({ photoId, name, sub, actions }) {
  return `<div class="row">
    <img class="avatar-sm" data-photo="${photoId ?? ""}" alt="" />
    <div class="row-main"><div class="row-title">${esc(name)}</div><div class="row-sub">${esc(sub)}</div></div>
    <div class="row-actions">${actions}</div>
  </div>`;
}

function incomingRow(item) {
  return personRow({
    photoId: item.mainPhotoId,
    name: `${item.displayName}, ${item.age}`,
    sub: [item.cityName, item.distanceKm != null ? `${item.distanceKm} км` : null, item.hasIntro ? "с сообщением" : null]
      .filter(Boolean)
      .join(" · "),
    actions: `<button class="mini-btn" data-decline="${item.likeId}">Скрыть</button>
              <button class="mini-btn accent" data-accept="${item.likeId}" data-profile="${item.profileId}">Ответить ♥</button>`,
  });
}

function mutualRow(item) {
  return personRow({
    photoId: item.mainPhotoId,
    name: `${item.displayName}, ${item.age}`,
    sub: `Взаимная симпатия · ${timeAgo(item.createdAt)}`,
    actions: `<button class="mini-btn accent" data-chat="${item.profileId}">Написать</button>`,
  });
}

function outgoingRow(item) {
  return personRow({
    photoId: item.mainPhotoId,
    name: `${item.displayName}, ${item.age}`,
    sub: `Лайк отправлен · ${timeAgo(item.createdAt)}`,
    actions: `<button class="mini-btn" data-cancel="${item.likeId}">Отменить</button>`,
  });
}

/* ---------------- чаты ---------------- */

async function renderChats() {
  const screen = $("#screen");
  screen.innerHTML = `<h2 class="section-title">Сообщения</h2><div class="list" id="chats-list"><div class="hint">Загрузка…</div></div>`;
  try {
    const chats = await rawRequest("/chats");
    const list = $("#chats-list");
    if (!chats.length) {
      list.innerHTML = `<div class="empty"><strong>Чатов пока нет</strong>
        <span>Когда симпатия станет взаимной, чат появится здесь.</span>
        <button class="btn btn-ghost" id="go-feed">Смотреть анкеты</button></div>`;
      $("#go-feed")?.addEventListener("click", () => switchTab("feed"));
      return;
    }
    list.innerHTML = chats
      .map(
        (chat) => `<div class="row clickable" data-chat-id="${chat.chatId}">
          <img class="avatar-sm" data-photo="${chat.peer.mainPhotoId ?? ""}" alt="" />
          <div class="row-main">
            <div class="row-title">${esc(chat.peer.displayName)} ${chat.peer.isVerified ? ICON.verified : ""}
              ${chat.peer.isOnline ? '<span class="online-dot"></span>' : ""}</div>
            <div class="row-sub">${esc(chat.lastMessage?.preview ?? "Начните переписку")}</div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px">
            <span class="hint" style="font-size:11.5px">${timeAgo(chat.lastMessage?.createdAt ?? chat.createdAt)}</span>
            ${chat.unreadCount ? `<span class="badge" style="position:static">${chat.unreadCount}</span>` : ""}
          </div>
        </div>`,
      )
      .join("");
    hydratePhotos(list);
    for (const row of list.querySelectorAll("[data-chat-id]")) {
      row.addEventListener("click", () => openChatById(row.dataset.chatId));
    }
  } catch (error) {
    screen.innerHTML = `<div class="error">${esc(error.message)}</div>`;
  }
}

/** У взаимной симпатии нет chatId — находим чат по собеседнику. */
async function openPeerChat(profileId) {
  try {
    const chats = await rawRequest("/chats");
    const chat = chats.find((c) => c.peer?.profileId === profileId);
    if (!chat) return toast("Чат ещё не создан");
    openChatById(chat.chatId);
  } catch (error) {
    toast(error.message);
  }
}

async function openChatById(chatId) {
  if (!chatId) return toast("Чат не найден");
  state.chat = { chatId, messages: [] };
  state.tab = "chats";
  for (const btn of appEl.querySelectorAll(".tab")) btn.classList.toggle("active", btn.dataset.tab === "chats");
  const screen = $("#screen");
  screen.innerHTML = `<div class="boot"><div class="spinner"></div>Открываем чат…</div>`;
  try {
    const [chats, messages] = await Promise.all([
      rawRequest("/chats"),
      rawRequest(`/chats/${chatId}/messages?limit=50`),
    ]);
    const chat = chats.find((c) => c.chatId === chatId);
    state.chat = { chatId, peer: chat?.peer ?? null, messages: messages.items ?? [] };
    await rawRequest(`/chats/${chatId}/read`, { method: "POST", body: {} }).catch(() => {});
    renderChat();
    refreshBadges();
  } catch (error) {
    screen.innerHTML = `<div class="error">${esc(error.message)}</div>`;
  }
}

function renderChat() {
  const screen = $("#screen");
  const { chatId, peer, messages } = state.chat;
  screen.innerHTML = `
    <div class="chat-screen">
      <div class="chat-head">
        <button class="icon-btn" id="chat-back" aria-label="Назад">${ICON.back}</button>
        <img class="avatar-sm" style="width:42px;height:42px" data-photo="${peer?.mainPhotoId ?? ""}" alt="" />
        <div style="flex:1;min-width:0">
          <div class="row-title">${esc(peer?.displayName ?? "Чат")}</div>
          <div class="row-sub">${peer?.isOnline ? "в сети" : "не в сети"}</div>
        </div>
      </div>
      <div class="chat-body" id="chat-body">
        ${messages.length ? messages.map(messageBubble).join("") : `<div class="hint" style="text-align:center;margin:auto">Сообщений пока нет — напишите первым.</div>`}
      </div>
      <form class="chat-input" id="chat-form">
        <input class="input" id="chat-text" placeholder="Сообщение…" autocomplete="off" maxlength="4000" />
        <button class="icon-btn" type="submit" style="background:var(--accent);border:0;color:#fff" aria-label="Отправить">${ICON.send}</button>
      </form>
    </div>`;
  hydratePhotos(screen);
  $("#chat-back").addEventListener("click", () => switchTab("chats"));
  const body = $("#chat-body");
  body.scrollTop = body.scrollHeight;
  $("#chat-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = $("#chat-text");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    try {
      // API отвечает { message, duplicate } — берём именно message.
      const result = await rawRequest(`/chats/${chatId}/messages`, {
        method: "POST",
        body: { type: "TEXT", text, clientMessageId: `web-${crypto.randomUUID()}` },
      });
      const message = result.message ?? result;
      if (result.duplicate) return;
      state.chat.messages.push(message);
      appendBubble(message);
    } catch (error) {
      toast(error.message);
      input.value = text;
    }
  });
}

function messageBubble(message) {
  const mine = message.senderProfileId === state.me?.id;
  return `<div class="bubble ${mine ? "mine" : ""}" data-id="${message.id}">${esc(message.text ?? "")}
    <span class="bubble-time">${clock(message.createdAt)}</span></div>`;
}

function appendBubble(message) {
  const body = $("#chat-body");
  const hint = body.querySelector(".hint");
  if (hint) hint.remove();
  body.insertAdjacentHTML("beforeend", messageBubble(message));
  body.scrollTop = body.scrollHeight;
}

/* ---------------- профиль ---------------- */

async function renderProfile() {
  const screen = $("#screen");
  const me = state.me;
  const catalogs = await loadCatalogs();
  const interests = me.interestCodes.map((code) => catalogName("interests", code)).join(", ") || "не выбраны";
  screen.innerHTML = `
    <div class="profile-hero">
      <img data-photo="${me.mainPhotoId ?? ""}" alt="" />
      <div style="flex:1;min-width:0">
        <h2>${esc(me.displayName)} ${me.isVerified ? ICON.verified : ""}</h2>
        <div class="hint">${esc(me.cityName ?? "город не указан")} · ${me.completeness}% заполнено</div>
        <div class="hint" style="margin-top:4px">${esc(me.bio ?? "")}</div>
      </div>
    </div>
    <div class="stat-grid">
      <div class="stat"><b>${state.feedMeta?.skippedCount ?? 0}</b><span>пропущено</span></div>
      <div class="stat"><b id="stat-likes">—</b><span>симпатий</span></div>
      <div class="stat"><b id="stat-chats">—</b><span>чатов</span></div>
    </div>
    <div class="card" style="margin-bottom:14px">
      <div class="settings-row" style="padding-top:0">
        <div><div class="lbl">Анкета</div><div class="sub">Имя, о себе, город, интересы</div></div>
        <button class="mini-btn" id="edit-profile">Изменить</button>
      </div>
      <div class="settings-row">
        <div><div class="lbl">Приватность</div><div class="sub">Онлайн, расстояние, скрытие анкеты</div></div>
        <button class="mini-btn" id="open-privacy">Настройки</button>
      </div>
      <div class="settings-row">
        <div><div class="lbl">Верификация</div><div class="sub">Ручная проверка селфи модератором</div></div>
        <button class="mini-btn" id="open-verification">${me.isVerified ? "Пройдена" : "Пройти"}</button>
      </div>
      <div class="settings-row">
        <div><div class="lbl">Экспорт данных</div><div class="sub">Скачать копию своих данных (JSON)</div></div>
        <button class="mini-btn" id="export-data">Скачать</button>
      </div>
    </div>
    <div class="card" style="margin-bottom:14px">
      <div class="hint" style="margin-bottom:8px">Интересы</div>
      <div class="hint" style="color:var(--text)">${esc(interests)}</div>
      <div class="hint" style="margin:12px 0 4px">Цель знакомства</div>
      <div class="hint" style="color:var(--text)">${me.goals.map((g) => catalogName("goals", g)).join(", ") || "не указана"}</div>
    </div>
    <button class="btn btn-ghost btn-wide" id="logout">${ICON.logout} Выйти</button>
    <p class="hint" style="text-align:center;margin-top:14px">Демо-стенд LoveFace · API: /api/v1 · данные вымышленные</p>`;
  hydratePhotos(screen);
  $("#edit-profile").addEventListener("click", () => openEditProfile());
  $("#open-privacy").addEventListener("click", openPrivacy);
  $("#open-verification").addEventListener("click", openVerification);
  $("#export-data").addEventListener("click", exportData);
  $("#logout").addEventListener("click", async () => {
    try {
      await rawRequest("/auth/logout", { method: "POST", body: { refreshToken: state.refreshToken } });
    } catch {
      /* всё равно выходим */
    }
    clearSession();
    renderAuth();
  });
  try {
    const [counters, chats] = await Promise.all([rawRequest("/likes/counters"), rawRequest("/chats")]);
    if ($("#stat-likes")) $("#stat-likes").textContent = counters.incoming + counters.outgoing;
    if ($("#stat-chats")) $("#stat-chats").textContent = chats.length;
  } catch {
    /* не критично */
  }
}

function catalogName(group, code) {
  return state.catalogs?.[group]?.find((item) => item.code === code)?.nameRu ?? code;
}

/* ---------------- шторки ---------------- */

function openSheet(html) {
  const backdrop = $("#sheet");
  const sheet = backdrop.querySelector(".sheet");
  sheet.innerHTML = html;
  backdrop.hidden = false;
  backdrop.addEventListener(
    "click",
    (event) => {
      if (event.target === backdrop) closeSheet();
    },
    { once: true },
  );
  return sheet;
}
function closeSheet() {
  $("#sheet").hidden = true;
}

function sheetHeader(title) {
  return `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
    <h3 style="margin:0;font-size:19px">${esc(title)}</h3>
    <button class="icon-btn" data-close aria-label="Закрыть">${ICON.x}</button></div>`;
}

function bindClose(root) {
  root.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", closeSheet));
}

async function showNotifications() {
  const sheet = openSheet(`${sheetHeader("Уведомления")}<div id="notif-list" class="boot" style="padding:10px"><div class="spinner"></div></div>`);
  bindClose(sheet);
  try {
    const data = await rawRequest("/notifications?limit=30");
    const labels = {
      NEW_LIKE: "Новая симпатия",
      MATCH: "Взаимная симпатия",
      NEW_MESSAGE: "Новое сообщение",
      PROFILE_VERIFIED: "Профиль подтверждён",
      LIKE_DECLINED: "Симпатию скрыли",
    };
    $("#notif-list").outerHTML = data.items.length
      ? `<div class="list">${data.items
          .map(
            (n) => `<div class="row ${n.payload?.chatId ? "clickable" : ""}" ${n.payload?.chatId ? `data-notif-chat="${n.payload.chatId}"` : ""}><div class="row-main">
              <div class="row-title">${esc(labels[n.type] ?? n.type)} ${n.isRead ? "" : '<span class="online-dot"></span>'}</div>
              <div class="row-sub">${esc(n.payload?.preview ?? n.payload?.displayName ?? n.payload?.message ?? "")}</div>
              <div class="hint" style="font-size:11.5px">${timeAgo(n.createdAt)}</div>
            </div></div>`,
          )
          .join("")}</div>`
      : `<div class="empty"><strong>Пока тихо</strong><span>Здесь появятся лайки, мэтчи и сообщения.</span></div>`;
    for (const row of sheet.querySelectorAll("[data-notif-chat]")) {
      row.addEventListener("click", () => {
        closeSheet();
        openChatById(row.dataset.notifChat);
      });
    }
    await rawRequest("/notifications/read-all", { method: "POST", body: {} }).catch(() => {});
    refreshBadges();
  } catch (error) {
    $("#notif-list").textContent = error.message;
  }
}

function showMenu() {
  const sheet = openSheet(`
    ${sheetHeader("Меню")}
    <div class="list">
      <button class="btn btn-ghost btn-wide" id="menu-favorites">Избранное</button>
      <button class="btn btn-ghost btn-wide" id="menu-history">Кто смотрел профиль</button>
      <button class="btn btn-ghost btn-wide" id="menu-docs">Документы и правила</button>
      <button class="btn btn-ghost btn-wide" id="menu-api">Открыть документацию API</button>
    </div>`);
  bindClose(sheet);
  $("#menu-favorites").addEventListener("click", () => {
    closeSheet();
    showFavorites();
  });
  $("#menu-history").addEventListener("click", () => {
    closeSheet();
    showHistory();
  });
  $("#menu-docs").addEventListener("click", async () => {
    const data = await rawRequest("/auth/documents").catch(() => null);
    const rows = data
      ? Object.entries(data)
          .map(([key, value]) => `<div class="settings-row"><div class="lbl">${esc(key)}</div><span class="hint">${esc(JSON.stringify(value))}</span></div>`)
          .join("")
      : "<div class='hint'>Не удалось загрузить</div>";
    closeSheet();
    const sheet2 = openSheet(`${sheetHeader("Документы")}<div class="card">${rows}</div>`);
    bindClose(sheet2);
  });
  $("#menu-api").addEventListener("click", () => window.open("/api/docs", "_blank"));
}

async function showFavorites() {
  const sheet = openSheet(`${sheetHeader("Избранное")}<div id="fav-list" class="boot" style="padding:10px"><div class="spinner"></div></div>`);
  bindClose(sheet);
  try {
    const data = await rawRequest("/favorites");
    $("#fav-list").outerHTML = data.items.length
      ? `<div class="list">${data.items
          .map(
            (f) => `<div class="row"><img class="avatar-sm" data-photo="${f.profile?.mainPhotoId ?? ""}" alt="" />
              <div class="row-main"><div class="row-title">${esc(f.profile?.displayName ?? "Профиль")}</div>
              <div class="row-sub">${esc(f.profile?.cityName ?? "")}</div></div>
              <button class="mini-btn" data-unfav="${f.id}">Убрать</button></div>`,
          )
          .join("")}</div>`
      : `<div class="empty"><strong>Пусто</strong><span>Добавляйте людей в избранное из ленты.</span></div>`;
    hydratePhotos(sheet);
    sheet.querySelectorAll("[data-unfav]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        try {
          await rawRequest(`/favorites/by-id/${btn.dataset.unfav}`, { method: "DELETE" });
          btn.closest(".row").remove();
        } catch (error) {
          toast(error.message);
        }
      }),
    );
  } catch (error) {
    $("#fav-list").textContent = error.message;
  }
}

async function showHistory() {
  const sheet = openSheet(`${sheetHeader("Кто смотрел профиль")}<div id="hist-list" class="boot" style="padding:10px"><div class="spinner"></div></div>`);
  bindClose(sheet);
  try {
    const data = await rawRequest("/profile-history/viewed-me?limit=30");
    $("#hist-list").outerHTML = data.items.length
      ? `<div class="list">${data.items
          .map(
            (v) => `<div class="row"><img class="avatar-sm" data-photo="${v.profile?.mainPhotoId ?? ""}" alt="" />
              <div class="row-main"><div class="row-title">${esc(v.profile?.displayName ?? "Профиль")}</div>
              <div class="row-sub">${timeAgo(v.viewedAt)}</div></div></div>`,
          )
          .join("")}</div>`
      : `<div class="empty"><strong>Пока никто</strong><span>История просмотров появится здесь.</span></div>`;
    hydratePhotos(sheet);
  } catch (error) {
    $("#hist-list").textContent = error.message;
  }
}

async function openPrivacy() {
  const privacy = await rawRequest("/privacy/settings").catch(() => null);
  if (!privacy) return toast("Не удалось загрузить настройки");
  state.privacy = privacy;
  const toggle = (key, label, sub) => `
    <div class="settings-row">
      <div><div class="lbl">${label}</div><div class="sub">${sub}</div></div>
      <label class="switch"><input type="checkbox" data-key="${key}" ${privacy[key] ? "checked" : ""}/><span class="track"></span></label>
    </div>`;
  const sheet = openSheet(`
    ${sheetHeader("Приватность")}
    <div class="card">
      ${toggle("showOnline", "Показывать «в сети»", "Собеседники видят вашу активность")}
      ${toggle("showDistance", "Показывать расстояние", "Вместо километров будет «неизвестно»")}
      ${toggle("acceptIntroMessages", "Принимать сообщения без мэтча", "Входящие «приветствия» от других")}
      ${toggle("introFromVerifiedOnly", "Только от проверенных", "Сообщения только от верифицированных")}
      <div class="settings-row">
        <div><div class="lbl">Видимость анкеты</div><div class="sub">Скрытая анкета пропадает из ленты</div></div>
        <select class="input" id="vis-select" style="width:auto;padding:9px 12px">
          <option value="PUBLIC" ${privacy.visibility === "PUBLIC" ? "selected" : ""}>Видна всем</option>
          <option value="HIDDEN" ${privacy.visibility === "HIDDEN" ? "selected" : ""}>Скрыта</option>
        </select>
      </div>
    </div>
    <button class="btn btn-primary btn-wide" id="privacy-save" style="margin-top:14px">Сохранить</button>`);
  bindClose(sheet);
  $("#privacy-save").addEventListener("click", async () => {
    const body = {};
    for (const input of sheet.querySelectorAll("input[data-key]")) body[input.dataset.key] = input.checked;
    body.visibility = $("#vis-select").value;
    try {
      state.privacy = await rawRequest("/privacy/settings", { method: "PATCH", body });
      toast("Настройки приватности сохранены");
      closeSheet();
    } catch (error) {
      toast(error.message);
    }
  });
}

async function openVerification() {
  const status = await rawRequest("/verification/me").catch(() => null);
  if (!status) return toast("Не удалось загрузить статус");
  const current = status.request;
  const sheet = openSheet(`
    ${sheetHeader("Верификация")}
    <div class="card" style="margin-bottom:14px">
      <div class="lbl" style="font-weight:650;margin-bottom:6px">${status.isVerified ? "Профиль подтверждён ✓" : "Ручная проверка селфи"}</div>
      <div class="hint">${esc(status.selfiePolicy?.note ?? "")}</div>
      <div class="hint" style="margin-top:8px">Селфи хранится только до решения модератора и затем удаляется.</div>
      ${current ? `<div class="hint" style="margin-top:10px">Статус заявки: <b style="color:var(--text)">${esc(current.status)}</b>${current.decisionNote ? ` · ${esc(current.decisionNote)}` : ""}</div>` : ""}
    </div>
    ${
      status.isVerified
        ? ""
        : `<div class="field"><label>Селфи (jpg/png, до 10 МБ)</label>
             <input class="input" type="file" id="selfie" accept="image/*" /></div>
           <button class="btn btn-primary btn-wide" id="verify-send" style="margin-top:8px">Отправить на проверку</button>
           ${current ? `<button class="btn btn-ghost btn-wide" id="verify-revoke" style="margin-top:8px">Отозвать заявку</button>` : ""}`
    }`);
  bindClose(sheet);
  $("#verify-send")?.addEventListener("click", async () => {
    const file = $("#selfie").files?.[0];
    if (!file) return toast("Выберите фото");
    const form = new FormData();
    form.append("file", file);
    try {
      await rawRequest("/verification/requests", { method: "POST", body: form, isForm: true });
      toast("Заявка отправлена модератору");
      closeSheet();
    } catch (error) {
      toast(error.code === "CONFLICT" ? "Заявка уже отправлена или лимит на сегодня" : error.message);
    }
  });
  $("#verify-revoke")?.addEventListener("click", async () => {
    try {
      await rawRequest("/verification/requests", { method: "DELETE" });
      toast("Заявка отозвана");
      closeSheet();
    } catch (error) {
      toast(error.message);
    }
  });
}

async function openEditProfile(forceCreate = false) {
  const me = state.me;
  const catalogs = await loadCatalogs();
  const interestSet = new Set(me.interestCodes);
  const goalSet = new Set(me.goals);
  const genderRow = forceCreate
    ? `<div class="field"><label>Я</label>
         <div class="interest-grid">
           <button class="tag" data-gender="MALE">Парень</button>
           <button class="tag" data-gender="FEMALE">Девушка</button>
         </div></div>`
    : "";
  const sheet = openSheet(`
    ${sheetHeader(forceCreate ? "Заполните анкету" : "Редактировать анкету")}
    ${genderRow}
    <div class="field"><label>Имя</label><input class="input" id="ed-name" value="${esc(me.displayName)}" maxlength="40"/></div>
    <div class="field"><label>Город</label><input class="input" id="ed-city" value="${esc(me.cityName ?? "")}" maxlength="100"/></div>
    <div class="field"><label>О себе</label><textarea class="input" id="ed-bio" maxlength="500">${esc(me.bio ?? "")}</textarea></div>
    <div class="field"><label>Работа</label><input class="input" id="ed-work" value="${esc(me.work ?? "")}" maxlength="100"/></div>
    <div class="field"><label>Рост, см</label><input class="input" id="ed-height" type="number" min="120" max="230" value="${me.heightCm ?? ""}"/></div>
    <div class="hint" style="margin:14px 0 8px">Интересы</div>
    <div class="interest-grid">${catalogs.interests
      .map((i) => `<button class="tag ${interestSet.has(i.code) ? "on" : ""}" data-interest="${i.code}">${esc(i.nameRu)}</button>`)
      .join("")}</div>
    <div class="hint" style="margin:14px 0 8px">Цель</div>
    <div class="interest-grid">${catalogs.goals
      .map((g) => `<button class="tag ${goalSet.has(g.code) ? "on" : ""}" data-goal="${g.code}">${esc(g.nameRu)}</button>`)
      .join("")}</div>
    <button class="btn btn-primary btn-wide" id="ed-save" style="margin-top:16px">Сохранить</button>`);
  bindClose(sheet);
  sheet.querySelectorAll("[data-interest]").forEach((btn) =>
    btn.addEventListener("click", () => {
      btn.classList.toggle("on");
      if (btn.classList.contains("on")) interestSet.add(btn.dataset.interest);
      else interestSet.delete(btn.dataset.interest);
    }),
  );
  sheet.querySelectorAll("[data-goal]").forEach((btn) =>
    btn.addEventListener("click", () => {
      sheet.querySelectorAll("[data-goal]").forEach((other) => other.classList.remove("on"));
      btn.classList.add("on");
      goalSet.clear();
      goalSet.add(btn.dataset.goal);
    }),
  );
  let pickedGender = null;
  sheet.querySelectorAll("[data-gender]").forEach((btn) =>
    btn.addEventListener("click", () => {
      sheet.querySelectorAll("[data-gender]").forEach((other) => other.classList.remove("on"));
      btn.classList.add("on");
      pickedGender = btn.dataset.gender;
    }),
  );
  $("#ed-save").addEventListener("click", async () => {
    const heightValue = $("#ed-height").value.trim();
    const body = {
      ...(pickedGender ? { gender: pickedGender } : {}),
      displayName: $("#ed-name").value.trim(),
      cityName: $("#ed-city").value.trim() || null,
      bio: $("#ed-bio").value.trim() || null,
      work: $("#ed-work").value.trim() || null,
      heightCm: heightValue ? Number(heightValue) : null,
      interests: [...interestSet],
      goals: [...goalSet],
    };
    try {
      await rawRequest("/profiles/me", { method: "PATCH", body });
      await loadMe();
      closeSheet();
      if (forceCreate) {
        toast("Анкета создана — добавьте фото и опубликуйте её");
        openPublishSheet();
      } else {
        toast("Анкета сохранена");
      }
      renderProfile();
    } catch (error) {
      toast(error.message);
    }
  });
}


/** Первичная публикация: фото (обязательно) + принятие документов. */
async function openPublishSheet() {
  const media = await rawRequest("/profiles/me/media").catch(() => ({ photos: [] }));
  const sheet = openSheet(`
    ${sheetHeader("Добавьте фото и опубликуйте")}
    <div class="field"><label>Фото (jpg/png, до 10 МБ)</label>
      <input class="input" type="file" id="pub-photo" accept="image/*" /></div>
    <div class="hint" id="pub-count">Сейчас фото: ${media.photos?.length ?? 0}</div>
    <button class="btn btn-primary btn-wide" id="pub-save" style="margin-top:14px">Опубликовать анкету</button>
    <p class="hint" style="margin-top:10px">Публикуя, вы принимаете правила и политику конфиденциальности
      и подтверждаете, что вам 18+.</p>`);
  bindClose(sheet);
  $("#pub-save").addEventListener("click", async () => {
    const file = $("#pub-photo").files?.[0];
    try {
      if (file) {
        const form = new FormData();
        form.append("file", file);
        await rawRequest("/profiles/me/media/photos", { method: "POST", body: form, isForm: true });
        $("#pub-count").textContent = "Фото загружено";
        await loadMe();
      }
      await rawRequest("/profiles/me/publish", {
        method: "POST",
        body: { termsAccepted: true, privacyPolicyAccepted: true, pdConsentAccepted: true },
      });
      toast("Анкета опубликована!");
      closeSheet();
      renderProfile();
    } catch (error) {
      toast(error.code === "VALIDATION" ? "Сначала добавьте хотя бы одно фото" : error.message);
    }
  });
}

async function exportData() {
  try {
    const res = await fetch(`${API}/privacy/export`, {
      method: "POST",
      headers: { authorization: `Bearer ${state.accessToken}` },
    });
    if (!res.ok) throw new Error(`Ошибка ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "loveface-export.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast("Экспорт данных скачан");
  } catch (error) {
    toast(error.message);
  }
}

/* ---------------- старт ---------------- */

(async function start() {
  if (!state.accessToken) {
    renderAuth();
    return;
  }
  try {
    await boot();
  } catch {
    clearSession();
    renderAuth();
  }
})();
