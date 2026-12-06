import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { AppModule } from "../src/app.module";
import { HttpExceptionFilter } from "../src/common/filters/http-exception.filter";
import { ResponseInterceptor } from "../src/common/interceptors/response.interceptor";
import { PrismaService } from "../src/prisma/prisma.service";

const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;

/** Сквозной сценарий пользователя + устойчивость/лимиты (Этап 13). */
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(32, 1),
]);

describeDb("Quality & end-to-end journey (e2e, PostgreSQL)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  // Телефоны, которые создаёт этот файл: +79992<tag:6>. Чистим ровно их.
  const tagPhones = Array.from(
    { length: 11 },
    (_, i) => `+79992${String(i + 1).padStart(6, "0")}`,
  );

  const makeUser = async (
    tag: string,
    name: string,
    gender: "MALE" | "FEMALE",
  ) => {
    const phone = `+79992${tag.padStart(6, "0")}`.slice(0, 14);
    const first = await http
      .post("/api/v1/auth/phone/request-code")
      .send({ phone, purpose: "REGISTRATION" })
      .expect(201);
    const code = first.body.data.devCode as string;
    const reg = await http
      .post("/api/v1/auth/register/email")
      .send({
        email: `qa-${tag}@test.local`,
        password: "Passw0rd!",
        phone,
        phoneCode: code,
        birthDate: "1992-02-02",
      })
      .expect(201);
    const token = reg.body.data.tokens.accessToken as string;
    await http
      .patch("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .send({
        displayName: name,
        gender,
        cityName: "Москва",
        bio: "QA-профиль для сквозных сценариев",
      })
      .expect(200);
    await http
      .post("/api/v1/profiles/me/media/photos")
      .set("Authorization", `Bearer ${token}`)
      .attach("file", JPEG, { filename: "a.jpg", contentType: "image/jpeg" })
      .expect(201);
    await http
      .post("/api/v1/profiles/me/publish")
      .set("Authorization", `Bearer ${token}`)
      .send({
        termsAccepted: true,
        privacyPolicyAccepted: true,
        pdConsentAccepted: true,
      })
      .expect(201);
    const me = await http
      .get("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    return {
      token,
      profileId: me.body.data.profile.id as string,
      refresh: reg.body.data.tokens.refreshToken as string,
      email: `qa-${tag}@test.local`,
    };
  };

  beforeAll(async () => {
    process.env.DEV_EXPOSE_SMS_CODE = "true";
    process.env.MEDIA_LOCAL_DIR = "/tmp/loveface-media-qa";
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalInterceptors(new ResponseInterceptor());
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    const users = await prisma.user.findMany({
      where: { phoneNormalized: { in: tagPhones } },
      select: { id: true, profile: { select: { id: true } } },
    });
    const ids = users.map((u) => u.id);
    const profileIds = users
      .map((u) => u.profile?.id)
      .filter((x): x is string => Boolean(x));
    if (profileIds.length) {
      const chats = await prisma.chatMember.findMany({
        where: { profileId: { in: profileIds } },
        select: { chatId: true },
      });
      const chatIds = [...new Set(chats.map((c) => c.chatId))];
      const reports = await prisma.report.findMany({
        where: {
          OR: [
            { reporterProfileId: { in: profileIds } },
            { targetProfileId: { in: profileIds } },
          ],
        },
        select: { id: true },
      });
      const reportIds = reports.map((r) => r.id);
      const cases = await prisma.moderationCase.findMany({
        where: {
          OR: [
            { targetId: { in: profileIds } },
            { reportId: { in: reportIds } },
          ],
        },
        select: { id: true },
      });
      await prisma.moderationAction
        .deleteMany({ where: { caseId: { in: cases.map((c) => c.id) } } })
        .catch(() => undefined);
      await prisma.appeal
        .deleteMany({ where: { caseId: { in: cases.map((c) => c.id) } } })
        .catch(() => undefined);
      await prisma.moderationCase
        .deleteMany({ where: { id: { in: cases.map((c) => c.id) } } })
        .catch(() => undefined);
      await prisma.report
        .deleteMany({ where: { id: { in: reportIds } } })
        .catch(() => undefined);
      await prisma.notification
        .deleteMany({ where: { userId: { in: ids } } })
        .catch(() => undefined);
      await prisma.messageVisibility
        .deleteMany({ where: { message: { chatId: { in: chatIds } } } })
        .catch(() => undefined);
      await prisma.message
        .deleteMany({ where: { chatId: { in: chatIds } } })
        .catch(() => undefined);
      await prisma.callSession
        .deleteMany({ where: { chatId: { in: chatIds } } })
        .catch(() => undefined);
      await prisma.callConsent
        .deleteMany({ where: { chatId: { in: chatIds } } })
        .catch(() => undefined);
      await prisma.chatMember
        .deleteMany({ where: { chatId: { in: chatIds } } })
        .catch(() => undefined);
      await prisma.match
        .deleteMany({
          where: {
            OR: [
              { profileAId: { in: profileIds } },
              { profileBId: { in: profileIds } },
            ],
          },
        })
        .catch(() => undefined);
      await prisma.chat
        .deleteMany({ where: { id: { in: chatIds } } })
        .catch(() => undefined);
    }
    if (ids.length)
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }, 180000);

  afterAll(async () => {
    await app?.close();
  }, 30000);

  it("Полный путь: регистрация → анкета → лента → лайк → мэтч → чат → сообщение → жалоба → модерация", async () => {
    const a = await makeUser("1", "Ксения", "FEMALE");
    const b = await makeUser("2", "Марк", "MALE");

    // Лента B видит A (город тот же, оба опубликованы).
    const feed = await http
      .get("/api/v1/discovery/feed?limit=20")
      .set("Authorization", `Bearer ${b.token}`)
      .expect(200);
    const seen = (feed.body.data.items as Array<{ profileId: string }>).some(
      (c) => c.profileId === a.profileId,
    );
    expect(seen).toBe(true);
    // В карточках нет точных координат и контактов.
    expect(JSON.stringify(feed.body.data)).not.toMatch(
      /latitude|longitude|@test\.local|\+7999/,
    );

    // A лайкает B, B лайкает A → мэтч и чат.
    await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${a.token}`)
      .send({ targetProfileId: b.profileId })
      .expect(201);
    const match = await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${b.token}`)
      .send({ targetProfileId: a.profileId })
      .expect(201);
    expect(match.body.data.matched).toBe(true);
    const chatId = match.body.data.chatId as string;

    const chats = await http
      .get("/api/v1/chats")
      .set("Authorization", `Bearer ${a.token}`)
      .expect(200);
    expect(chats.body.data.find((c: any) => c.chatId === chatId)).toBeTruthy();

    const sent = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${a.token}`)
      .send({
        type: "TEXT",
        text: "Привет! Как проходит день?",
        clientMessageId: "qa-journey-1",
      })
      .expect(201);
    await http
      .post(`/api/v1/chats/${chatId}/read`)
      .set("Authorization", `Bearer ${b.token}`)
      .send({})
      .expect(201);
    const statuses = await http
      .get(
        `/api/v1/messages/status?chatId=${chatId}&ids=${sent.body.data.message.id}`,
      )
      .set("Authorization", `Bearer ${a.token}`)
      .expect(200);
    expect(JSON.stringify(statuses.body.data)).toContain("read");

    // Жалоба на сообщение → появляется обращение у модератора.
    const report = await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${b.token}`)
      .send({
        targetType: "MESSAGE",
        targetId: sent.body.data.message.id,
        category: "SPAM",
      })
      .expect(201);
    expect(report.body.data.caseId).toBeTruthy();
    const kase = await prisma.moderationCase.findUnique({
      where: { id: report.body.data.caseId },
    });
    expect(kase?.status).toBe("OPEN");
  }, 120000);

  it("Refresh-ротация и reuse-detection: повтор старого refresh отзывает сессии", async () => {
    const u = await makeUser("3", "Олег", "MALE");
    const r1 = await http
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: u.refresh })
      .expect(201);
    const newRefresh = r1.body.data.tokens.refreshToken as string;
    expect(newRefresh).not.toBe(u.refresh);
    // Повторное использование старого токена — 401 и отзыв цепочки.
    await http
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: u.refresh })
      .expect(401);
    await http
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: newRefresh })
      .expect(401);
  });

  it("Ограничение частоты: массовые жалобы упираются в 429", async () => {
    const u = await makeUser("4", "Пётр", "MALE");
    // 10 жалоб разрешены в окно 10 минут, 11-я — отказ.
    let limited = false;
    for (let i = 0; i < 12; i++) {
      const res = await http
        .post("/api/v1/reports")
        .set("Authorization", `Bearer ${u.token}`)
        .send({
          targetType: "PROFILE",
          targetId: "00000000-0000-4000-8000-000000000000",
          category: "SPAM",
        });
      if (
        res.status === 429 ||
        res.status === 409 ||
        res.body?.error?.code === "RATE_LIMITED"
      ) {
        limited = true;
        break;
      }
    }
    expect(limited).toBe(true);
  });

  it("Идемпотентность лайка под нагрузкой: 10 параллельных → один активный лайк", async () => {
    const from = await makeUser("5", "Рита", "FEMALE");
    const to = await makeUser("6", "Степан", "MALE");
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        http
          .post("/api/v1/likes")
          .set("Authorization", `Bearer ${from.token}`)
          .send({ targetProfileId: to.profileId }),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    const active = await prisma.like.count({
      where: {
        fromProfileId: from.profileId,
        toProfileId: to.profileId,
        status: "ACTIVE",
      },
    });
    expect(active).toBe(1);
  });

  it("Доступы: чужие ресурсы закрыты (IDOR по чату, сообщению, устройству)", async () => {
    const a = await makeUser("7", "Ульяна", "FEMALE");
    const b = await makeUser("8", "Фёдор", "MALE");
    const c = await makeUser("9", "Харитон", "MALE");
    await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${a.token}`)
      .send({ targetProfileId: b.profileId })
      .expect(201);
    const m = await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${b.token}`)
      .send({ targetProfileId: a.profileId })
      .expect(201);
    const chatId = m.body.data.chatId as string;
    const msg = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${a.token}`)
      .send({ type: "TEXT", text: "приват", clientMessageId: "qa-idor-1" })
      .expect(201);

    await http
      .get(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${c.token}`)
      .expect(404);
    // Для неучастника чата edit отклоняется (404 на чате при проверке членства либо 403 по авторству —
    // оба варианта не раскрывают существование сообщения).
    const editAttempt = await http
      .patch(`/api/v1/messages/${msg.body.data.message.id}`)
      .set("Authorization", `Bearer ${c.token}`)
      .send({ text: "взлом" });
    expect([403, 404]).toContain(editAttempt.status);
    await http
      .get(`/api/v1/chats/${chatId}/call-consents`)
      .set("Authorization", `Bearer ${c.token}`)
      .expect(404);
  });

  it("Удаление с восстановлением: скрытие сообщения «только у меня» и возврат истории не ломают собеседника", async () => {
    const a = await makeUser("10", "Эмма", "FEMALE");
    const b = await makeUser("11", "Юрий", "MALE");
    await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${a.token}`)
      .send({ targetProfileId: b.profileId })
      .expect(201);
    const m = await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${b.token}`)
      .send({ targetProfileId: a.profileId })
      .expect(201);
    const chatId = m.body.data.chatId as string;
    const msg = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${a.token}`)
      .send({ type: "TEXT", text: "временное", clientMessageId: "qa-del-1" })
      .expect(201);

    await http
      .delete(`/api/v1/messages/${msg.body.data.message.id}`)
      .set("Authorization", `Bearer ${a.token}`)
      .send({ scope: "me" })
      .expect(200);
    const mine = await http
      .get(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${a.token}`)
      .expect(200);
    expect(
      mine.body.data.items.some((x: any) => x.id === msg.body.data.message.id),
    ).toBe(false);
    const theirs = await http
      .get(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${b.token}`)
      .expect(200);
    expect(
      theirs.body.data.items.some(
        (x: any) => x.id === msg.body.data.message.id,
      ),
    ).toBe(true);

    // Очистка истории у A и повторная загрузка — B ничего не теряет.
    await http
      .delete(`/api/v1/chats/${chatId}/history`)
      .set("Authorization", `Bearer ${a.token}`)
      .expect(200);
    const afterClear = await http
      .get(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${a.token}`)
      .expect(200);
    expect(afterClear.body.data.items).toHaveLength(0);
    const stillTheirs = await http
      .get(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${b.token}`)
      .expect(200);
    expect(stillTheirs.body.data.items.length).toBeGreaterThan(0);
  });
});
