/**
 * Сидинг демо-данных LoveFace через реальный публичный API.
 *
 * Зачем через HTTP, а не напрямую в БД: так создаются все связанные записи
 * (сессии, согласия на документы, валидация анкеты, мэтчи, чаты, уведомления)
 * ровно теми же путями, что и у настоящего пользователя.
 *
 * Запуск: API_URL=http://localhost:3000 node scripts/seed-demo.mjs
 */
import { readFile } from 'node:fs/promises';

const API = (process.env.API_URL ?? 'http://localhost:3000') + '/api/v1';
const AVATARS_DIR = process.env.AVATARS_DIR ?? '/tmp/avatars';
const PASSWORD = 'DemoPass123!';

const PEOPLE = [
  { name: 'Анна', gender: 'FEMALE', age: 27, city: 'Москва', avatar: 'c1.jpg', bio: 'Люблю кофе, фотоаппарат и длинные прогулки по городу. Ищу человека, с которым не скучно молчать.',
    interests: ['PHOTO', 'TRAVEL', 'MUSIC'], goals: ['SERIOUS_RELATIONSHIP'], height: 168, work: 'фотограф' },
  { name: 'Дмитрий', gender: 'MALE', age: 31, city: 'Москва', avatar: 'c2.jpg', bio: 'Инженер днём, гитарист вечером. Готовлю лучшую пасту в районе.',
    interests: ['TECH', 'MUSIC', 'COOKING'], goals: ['SERIOUS_RELATIONSHIP', 'COMMUNICATION'], height: 183, work: 'инженер' },
  { name: 'Ольга', gender: 'FEMALE', age: 24, city: 'Москва', avatar: 'c3.jpg', bio: 'Танцую, пока не устану. Люблю спонтанные поездки и маленькие кофейни.',
    interests: ['DANCE', 'TRAVEL', 'MOVIES'], goals: ['DATING', 'FRIENDSHIP'], height: 172, work: 'SMM-менеджер' },
  { name: 'Максим', gender: 'MALE', age: 28, city: 'Москва', avatar: 'c4.jpg', bio: 'Читаю больше, чем сплю. Покажу свой любимый независимый книжный.',
    interests: ['BOOKS', 'MOVIES', 'TECH'], goals: ['SERIOUS_RELATIONSHIP'], height: 179, work: 'продуктовый дизайнер' },
  { name: 'Екатерина', gender: 'FEMALE', age: 34, city: 'Москва', avatar: 'c5.jpg', bio: 'Йога утром, вино и сыр вечером. Не люблю мелкие разговоры.',
    interests: ['YOGA', 'ART', 'COOKING'], goals: ['SERIOUS_RELATIONSHIP', 'FAMILY'], height: 165, work: 'юрист' },
  { name: 'Илья', gender: 'MALE', age: 29, city: 'Москва', avatar: 'c6.jpg', bio: 'Бегаю по набережной, собираю винил. Ищу ту, с кем тепло.',
    interests: ['SPORT', 'MUSIC', 'NATURE'], goals: ['SERIOUS_RELATIONSHIP', 'FRIENDSHIP'], height: 186, work: 'аналитик' },
  { name: 'Мария', gender: 'FEMALE', age: 30, city: 'Химки', avatar: 'c1.jpg', bio: 'Пишу код и стихи. Покажу свой любимый кинозал.',
    interests: ['TECH', 'BOOKS', 'MOVIES'], goals: ['COMMUNICATION', 'DATING'], height: 164, work: 'разработчик' },
  { name: 'Артём', gender: 'MALE', age: 26, city: 'Москва', avatar: 'c2.jpg', bio: 'Фотографирую город на плёнку. Люблю готовить для друзей.',
    interests: ['PHOTO', 'COOKING', 'TRAVEL'], goals: ['FRIENDSHIP', 'DATING'], height: 180, work: 'фотограф' },
];

const DEMO_EMAIL = process.env.DEMO_EMAIL ?? 'demo@loveface.test';
const DEMO_PHONE = '+79990000001';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const phoneCounter = (i) => `+7999000${String(1000 + i).padStart(4, '0')}`;

let failures = 0;
function check(res, label) {
  if (!res.ok) {
    failures += 1;
    console.error(`✗ ${label}: ${res.status} ${(res.body ?? '').slice(0, 200)}`);
    return false;
  }
  return true;
}

async function call(method, path, { token, json, form } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  let body;
  if (json) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }
  const res = await fetch(`${API}${path}`, { method, headers, body });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  const ok = res.ok;
  return { ok, status: res.status, data: parsed?.data, body: text, error: parsed?.error };
}


/**
 * Лента исключает всё, что демо-аккаунт уже «просмотрел» (запись создаётся при
 * каждом запросе ленты). Перед сидом удаляем эти отметки, чтобы демо-стенд снова
 * показывал анкеты. Работаем только со своими данными через публичный API:
 * GET /profile-history/viewed-by-me + DELETE /profile-history/viewed-by-me.
 */
async function cleanupDemoFeedViews(token) {
  // API не отдаёт source в истории, поэтому просто очищаем историю «кого смотрел я»
  // у демо-аккаунта, если она не пуста. Для демо-стенда это идемпотентно и ожидаемо.
  const history = await call('GET', '/profile-history/viewed-by-me?limit=1', { token });
  if (!history.ok || !(history.data?.total > 0)) return;
  const cleared = await call('DELETE', '/profile-history/viewed-by-me', { token });
  if (cleared.ok) console.log(`  ↺ история просмотров демо очищена (${cleared.data?.cleared ?? '?'}) — лента снова полная`);
}

async function registerPerson(person, index) {
  const phone = phoneCounter(index + 1);
  const email = `demo${index + 1}@loveface.test`;

  // 0) Идемпотентность: если аккаунт уже есть — просто входим (SMS-кулдаун не мешает).
  const birthYear = new Date().getFullYear() - person.age;
  let token = null;
  const existing = await call('POST', '/auth/login/email', { json: { email, password: PASSWORD } });
  if (existing.ok) {
    token = existing.data.tokens.accessToken;
  } else {
    // 1) SMS-код (dev-режим отдаёт код в ответе)
    const codeRes = await call('POST', '/auth/phone/request-code', { json: { phone, purpose: 'REGISTRATION' } });
    if (!check(codeRes, `request-code ${person.name}`)) return null;
    const devCode = codeRes.data?.devCode;
    if (!devCode) {
      console.error('DEV_EXPOSE_SMS_CODE должен быть включён на сервере');
      return null;
    }
    // 2) Регистрация
    const reg = await call('POST', '/auth/register/email', {
      json: { email, password: PASSWORD, phone, phoneCode: devCode, birthDate: `${birthYear}-05-15` },
    });
    if (reg.ok) {
      token = reg.data.tokens.accessToken;
    } else if (reg.status === 409) {
      const login = await call('POST', '/auth/login/email', { json: { email, password: PASSWORD } });
      if (!check(login, `login ${person.name}`)) return null;
      token = login.data.tokens.accessToken;
    } else {
      check(reg, `register ${person.name}`);
      return null;
    }
  }

  // 3) Анкета
  const patch = await call('PATCH', '/profiles/me', {
    token,
    json: {
      displayName: person.name,
      gender: person.gender,
      cityName: person.city,
      bio: person.bio,
      heightCm: person.height,
      work: person.work,
      interestCodes: person.interests,
      goals: person.goals,
      maritalStatus: 'SINGLE',
    },
  });
  if (!check(patch, `profile ${person.name}`)) return null;

  // 4) Локация — Москва с небольшим разбросом, чтобы работал радиус
  const lat = 55.7522 + (Math.random() - 0.5) * 0.06;
  const lng = 37.6156 + (Math.random() - 0.5) * 0.08;
  const location = await call('POST', '/profiles/me/location', { token, json: { latitude: lat, longitude: lng } });
  if (!location.ok) console.warn(`  ⚠ локация не сохранена для ${person.name}: ${location.status} ${location.error?.code ?? ''}`);

  // 5) Фото
  const bytes = await readFile(`${AVATARS_DIR}/${person.avatar}`);
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/jpeg' }), 'photo.jpg');
  const photo = await call('POST', '/profiles/me/media/photos', { token, form });
  if (!check(photo, `photo ${person.name}`)) return null;

  // 6) Публикация
  const publish = await call('POST', '/profiles/me/publish', {
    token,
    json: { termsAccepted: true, privacyPolicyAccepted: true, pdConsentAccepted: true },
  });
  if (!check(publish, `publish ${person.name}`)) return null;

  const me = await call('GET', '/profiles/me', { token });
  return {
    name: person.name,
    email,
    token,
    profileId: me.data?.profile?.id,
    photoId: photo.data?.photo?.id ?? me.data?.profile?.mainPhotoId,
  };
}

async function main() {
  console.log(`Сидим демо LoveFace → ${API}`);
  const health = await fetch(`${API}/health`);
  if (!health.ok) {
    console.error('API недоступен. Запустите сервер и повторите.');
    process.exit(1);
  }

  const people = [];
  for (const [i, person] of PEOPLE.entries()) {
    const created = await registerPerson(person, i);
    if (created) {
      people.push(created);
      console.log(`✓ ${person.name} (${created.profileId?.slice(0, 8)})`);
    }
    await sleep(120);
  }
  if (people.length < 4) {
    console.error(`Создано только ${people.length} профилей — дальше нет смысла.`);
    process.exit(1);
  }

  const byName = Object.fromEntries(people.map((p) => [p.name, p]));

  // Взаимные лайки → мэтч и чат
  const likePairs = [
    ['Анна', 'Дмитрий'],
    ['Анна', 'Максим'],
    ['Ольга', 'Илья'],
    ['Екатерина', 'Дмитрий'],
  ];
  for (const [a, b] of likePairs) {
    const pa = byName[a];
    const pb = byName[b];
    if (!pa || !pb) continue;
    await call('POST', '/likes', { token: pa.token, json: { targetProfileId: pb.profileId } });
    const mut = await call('POST', '/likes', { token: pb.token, json: { targetProfileId: pa.profileId } });
    if (mut.ok && mut.data?.matched) {
      const chatId = mut.data.chatId;
      console.log(`✓ мэтч ${a} ↔ ${b}, чат ${String(chatId).slice(0, 8)}`);
      // Несколько сообщений в чате
      const conversation = [
        [pa, 'Привет! Как проходит день?'],
        [pb, 'Привет! Отлично, только вернулся(ась) с прогулки. А у тебя?'],
        [pa, 'Тоже хорошо. Увидела твою фотографию — очень тёплая.'],
      ];
      for (const [who, text] of conversation) {
        await sleep(80);
        await call('POST', `/chats/${chatId}/messages`, {
          token: who.token,
          json: { type: 'TEXT', text, clientMessageId: `seed-${chatId.slice(0, 8)}-${Math.random().toString(36).slice(2, 8)}` },
        });
      }
    }
  }

  // Односторонние лайки (входящие для демо-аккаунта)
  const incoming = [
    ['Мария', 'Анна'],
    ['Артём', 'Анна'],
    ['Илья', 'Ольга'],
  ];
  for (const [from, to] of incoming) {
    const pf = byName[from];
    const pt = byName[to];
    if (pf && pt) await call('POST', '/likes', { token: pf.token, json: { targetProfileId: pt.profileId } });
  }

  // Демо-аккаунт для входа: уже существует как Анна? Нет — создаём отдельно и даём входящие.
  let demoToken = null;
  const demoLogin = await call('POST', '/auth/login/email', { json: { email: DEMO_EMAIL, password: PASSWORD } });
  if (demoLogin.ok) demoToken = demoLogin.data.tokens.accessToken;
  const demoCode = demoToken ? { ok: false } : await call('POST', '/auth/phone/request-code', { json: { phone: DEMO_PHONE, purpose: 'REGISTRATION' } });
  if (!demoToken && demoCode.ok && demoCode.data?.devCode) {
    const reg = await call('POST', '/auth/register/email', {
      json: { email: DEMO_EMAIL, password: PASSWORD, phone: DEMO_PHONE, phoneCode: demoCode.data.devCode, birthDate: '1995-06-01' },
    });
    if (reg.ok) demoToken = reg.data.tokens.accessToken;
    else if (reg.status === 409) {
      const login = await call('POST', '/auth/login/email', { json: { email: DEMO_EMAIL, password: PASSWORD } });
      if (login.ok) demoToken = login.data.tokens.accessToken;
    }
  }
  if (demoToken) {
    await call('PATCH', '/profiles/me', {
      token: demoToken,
      json: {
        displayName: 'Демо',
        gender: 'MALE',
        cityName: 'Москва',
        bio: 'Это демо-аккаунт LoveFace. Можно всё посмотреть и потрогать.',
        interestCodes: ['TECH', 'TRAVEL'],
        goals: ['COMMUNICATION'],
      },
    });
    await call('POST', '/profiles/me/location', { token: demoToken, json: { latitude: 55.7522, longitude: 37.6156 } });
    const bytes = await readFile(`${AVATARS_DIR}/c4.jpg`);
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'image/jpeg' }), 'photo.jpg');
    await call('POST', '/profiles/me/media/photos', { token: demoToken, form });
    await call('POST', '/profiles/me/publish', {
      token: demoToken,
      json: { termsAccepted: true, privacyPolicyAccepted: true, pdConsentAccepted: true },
    });
    // Повторный сид не должен прятать анкеты у демо-аккаунта: лента исключает
    // уже просмотренные карточки (ProfileView.source = DISCOVERY).
    await cleanupDemoFeedViews(demoToken);

    // Входящие ответные лайки: у Анны и Ольги взаимность уже есть, им лайк
    // повторно не нужен (иначе копится «Я лайкнул»). Екатерина — «ждёт ответа».
    const demoProfileId = (await call('GET', '/profiles/me', { token: demoToken })).data.profile.id;
    const existingMutual = new Set();
    const mutualNow = await call('GET', '/likes/mutual', { token: demoToken });
    for (const item of mutualNow.data?.items ?? []) existingMutual.add(item.displayName);
    for (const name of ['Анна', 'Ольга', 'Екатерина']) {
      if (existingMutual.has(name)) continue;
      const p = byName[name];
      if (p) await call('POST', '/likes', { token: p.token, json: { targetProfileId: demoProfileId } });
    }
    // Ответные лайки демо → мэтчи и переписка в «Чатах»
    for (const [name, lines] of [
      ['Анна', [
        ['peer', 'Привет! Демо-аккаунт? :)'],
        ['demo', 'Да, это витрина LoveFace — можно всё потрогать.'],
        ['peer', 'Тогда лайк взаимный, до встречи в чате!'],
      ]],
      ['Ольга', [
        ['peer', 'Симпатичная анкета. Люблю спонтанные поездки?'],
        ['demo', 'И я. Куда бы поехал(а) первым делом?'],
      ]],
    ]) {
      const p = byName[name];
      if (!p) continue;
      // Уже взаимно — не лайкаем повторно (иначе дубли в «Я лайкнул»), просто ищем чат.
      let chatId = null;
      if (existingMutual.has(name)) {
        const chats = await call('GET', '/chats', { token: demoToken });
        chatId = (chats.data ?? []).find((c) => c.peer?.profileId === p.profileId)?.chatId ?? null;
      } else {
        const mut = await call('POST', '/likes', { token: demoToken, json: { targetProfileId: p.profileId } });
        if (mut.ok && mut.data?.matched) chatId = mut.data.chatId;
      }
      if (!chatId) continue;
      for (const [lineIndex, [who, text]] of lines.entries()) {
        await sleep(60);
        // Детерминированный clientMessageId: повторный запуск сида не плодит дубли
        // (сервер возвращает duplicate: true на тот же ключ).
        const key = `seed-${name}-${lineIndex}`;
        await call('POST', `/chats/${chatId}/messages`, {
          token: who === 'demo' ? demoToken : p.token,
          json: { type: 'TEXT', text, clientMessageId: key },
        });
      }
      console.log(`✓ мэтч демо ↔ ${name}`);
    }
    console.log('✓ демо-аккаунт:', DEMO_EMAIL, '/', PASSWORD);
  }

  console.log(`\nГотово. Профилей: ${people.length + (demoToken ? 1 : 0)}. Ошибок: ${failures}`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
