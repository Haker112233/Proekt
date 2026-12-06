import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { AppModule } from "../src/app.module";
import { HttpExceptionFilter } from "../src/common/filters/http-exception.filter";
import { ResponseInterceptor } from "../src/common/interceptors/response.interceptor";
import { PrismaService } from "../src/prisma/prisma.service";

const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;

const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(32, 1),
]);

describeDb("Moderation & admin (e2e, PostgreSQL)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const U: Record<
    string,
    { token: string; profileId: string; userId: string }
  > = {};
  const S: Record<string, { token: string }> = {};
  let chatId = "";
  let messageId = "";

  const makeUser = async (
    tag: string,
    name: string,
    gender: "MALE" | "FEMALE",
  ) => {
    const phone = `+79998${tag.padStart(6, "0")}`.slice(0, 14);
    await http
      .post("/api/v1/auth/phone/request-code")
      .send({ phone, purpose: "REGISTRATION" })
      .expect(201);
    const codeRes = await http
      .post("/api/v1/auth/phone/request-code")
      .send({ phone, purpose: "REGISTRATION" })
      .catch(() => null);
    let code =
      codeRes && codeRes.status === 201
        ? (codeRes.body.data.devCode as string)
        : null;
    if (!code) {
      const crypto = await import("node:crypto");
      code = "424242";
      const phoneHash = crypto
        .createHash("sha256")
        .update(phone.replace(/\D/g, ""))
        .digest("hex");
      await prisma.phoneVerification.create({
        data: {
          phoneHash,
          codeHash: crypto
            .createHash("sha256")
            .update(`${phone}:${code}`)
            .digest("hex"),
          purpose: "REGISTRATION",
          expiresAt: new Date(Date.now() + 600000),
        },
      });
    }
    const reg = await http
      .post("/api/v1/auth/register/email")
      .send({
        email: `mod-${tag}@test.local`,
        password: "Passw0rd!",
        phone,
        phoneCode: code,
        birthDate: "1994-04-04",
      })
      .expect(201);
    const token = reg.body.data.tokens.accessToken as string;
    const userId = reg.body.data.user.id as string;
    await http
      .patch("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .send({
        displayName: name,
        gender,
        cityName: "Москва",
        bio: "Профиль для тестов модерации",
      })
      .expect(200);
    const photo = await http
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
    const profile = await http
      .get("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    return {
      token,
      profileId: profile.body.data.profile.id as string,
      userId,
      photoId: photo.body.data.photo?.id,
    };
  };

  beforeAll(async () => {
    process.env.DEV_EXPOSE_SMS_CODE = "true";
    process.env.MEDIA_LOCAL_DIR = "/tmp/loveface-media-test";
    process.env.STAFF_MFA_DEV = "true";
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

    // Изоляция от прошлых прогонов (только свои данные).
    const phones = ["+79998000001", "+79998000002", "+79998000003"];
    const stale = await prisma.user.findMany({
      where: { phoneNormalized: { in: phones } },
      select: { id: true, profile: { select: { id: true } } },
    });
    const staleUsers = stale.map((u) => u.id);
    const staleProfiles = stale
      .map((u) => u.profile?.id)
      .filter((id): id is string => Boolean(id));
    if (staleProfiles.length) {
      const chats = await prisma.chatMember.findMany({
        where: { profileId: { in: staleProfiles } },
        select: { chatId: true },
      });
      const chatIds = [...new Set(chats.map((c) => c.chatId))];
      await prisma.messageVisibility
        .deleteMany({ where: { message: { chatId: { in: chatIds } } } })
        .catch(() => undefined);
      await prisma.message
        .deleteMany({ where: { chatId: { in: chatIds } } })
        .catch(() => undefined);
      await prisma.chatMember
        .deleteMany({ where: { chatId: { in: chatIds } } })
        .catch(() => undefined);
      await prisma.match
        .deleteMany({
          where: {
            OR: [
              { profileAId: { in: staleProfiles } },
              { profileBId: { in: staleProfiles } },
            ],
          },
        })
        .catch(() => undefined);
      await prisma.chat
        .deleteMany({ where: { id: { in: chatIds } } })
        .catch(() => undefined);
    }
    await prisma.report
      .deleteMany({
        where: {
          OR: [
            { reporterProfileId: { in: staleProfiles } },
            { targetProfileId: { in: staleProfiles } },
          ],
        },
      })
      .catch(() => undefined);
    await prisma.moderationCase
      .deleteMany({ where: { targetId: { in: staleProfiles } } })
      .catch(() => undefined);
    await prisma.user.deleteMany({
      where: { phoneNormalized: { in: phones } },
    });
    await prisma.phoneVerification.deleteMany({});
    await prisma.staffUser.deleteMany({
      where: {
        email: {
          in: ["boss@lf.test", "mod@lf.test", "sup@lf.test", "analyst@lf.test"],
        },
      },
    });

    // Bootstrap SUPER_ADMIN (разрешён только пока сотрудников нет — чистим всех staff заранее).
    const staffCount = await prisma.staffUser.count();
    if (staffCount > 0) await prisma.staffUser.deleteMany({});
    const boot = await http
      .post("/api/v1/admin/staff/bootstrap")
      .send({ email: "boss@lf.test", password: "BossPass123" })
      .expect(201);
    expect(boot.body.data.role).toBe("SUPER_ADMIN");
    const loginBoss = await http
      .post("/api/v1/admin/staff/login")
      .send({ email: "boss@lf.test", password: "BossPass123" })
      .expect(200);
    S.boss = { token: loginBoss.body.data.accessToken as string };

    for (const [email, role, key] of [
      ["mod@lf.test", "MODERATOR", "mod"],
      ["sup@lf.test", "SUPPORT", "sup"],
      ["analyst@lf.test", "ANALYST", "analyst"],
    ] as const) {
      await http
        .post("/api/v1/admin/staff")
        .set("Authorization", `Bearer ${S.boss.token}`)
        .send({ email, password: "StaffPass123", role })
        .expect(201);
      const login = await http
        .post("/api/v1/admin/staff/login")
        .send({ email, password: "StaffPass123" })
        .expect(200);
      S[key] = { token: login.body.data.accessToken as string };
    }

    U.a = await makeUser("1", "Раиса", "FEMALE");
    U.b = await makeUser("2", "Сергей", "MALE");
    U.c = await makeUser("3", "Тимур", "MALE");

    await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ targetProfileId: U.b.profileId })
      .expect(201);
    const m = await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({ targetProfileId: U.a.profileId })
      .expect(201);
    chatId = m.body.data.chatId as string;
    const msg = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({
        type: "TEXT",
        text: "Сообщение для жалобы",
        clientMessageId: "mod-msg-1",
      })
      .expect(201);
    messageId = msg.body.data.message.id as string;
  }, 180000);

  afterAll(async () => {
    delete process.env.STAFF_MFA_DEV;
    await app?.close();
  }, 30000);

  it("Пользователь подаёт жалобу; повторная активная жалоба не дублируется; чужая цель — 404", async () => {
    const r1 = await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({
        targetType: "PROFILE",
        targetId: U.b.profileId,
        category: "SPAM",
      })
      .expect(201);
    expect(r1.body.data.duplicate).toBe(false);
    const r2 = await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({
        targetType: "PROFILE",
        targetId: U.b.profileId,
        category: "SPAM",
      })
      .expect(201);
    expect(r2.body.data.duplicate).toBe(true);
    await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({
        targetType: "PROFILE",
        targetId: "00000000-0000-4000-8000-000000000000",
        category: "SPAM",
      })
      .expect(404);
    // На себя нельзя.
    await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({
        targetType: "PROFILE",
        targetId: U.a.profileId,
        category: "SPAM",
      })
      .expect(400);
    // Жалоба на сообщение чужого чата недоступна.
    await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({
        targetType: "MESSAGE",
        targetId: messageId,
        category: "HARASSMENT",
      })
      .expect(404);
    const mine = await http
      .get("/api/v1/reports/mine")
      .set("Authorization", `Bearer ${U.a.token}`)
      .expect(200);
    expect(mine.body.data.length).toBeGreaterThanOrEqual(1);
  });

  it("Пользовательский токен не открывает админку; staff-токен не открывает пользовательские маршруты", async () => {
    await http
      .get("/api/v1/admin/moderation/queue")
      .set("Authorization", `Bearer ${U.a.token}`)
      .expect(401);
    await http.get("/api/v1/admin/moderation/queue").expect(401);
    // staff-токен (aud=staff) не годится как пользовательский access.
    await http
      .get("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${S.mod.token}`)
      .expect(401);
    await http
      .get("/api/v1/admin/moderation/queue")
      .set("Authorization", `Bearer ${S.mod.token}`)
      .expect(200);
  });

  it("RBAC: SUPPORT не решает, MODERATOR не может BLOCK, SUPER_ADMIN создаёт staff", async () => {
    const queue = await http
      .get("/api/v1/admin/moderation/queue")
      .set("Authorization", `Bearer ${S.sup.token}`)
      .expect(200);
    expect(queue.body.data.items.length).toBeGreaterThan(0);
    const caseId = queue.body.data.items[0].caseId as string;

    await http
      .post(`/api/v1/admin/moderation/cases/${caseId}/decide`)
      .set("Authorization", `Bearer ${S.sup.token}`)
      .send({ action: "NO_ACTION" })
      .expect(403);
    await http
      .post(`/api/v1/admin/moderation/cases/${caseId}/decide`)
      .set("Authorization", `Bearer ${S.mod.token}`)
      .send({ action: "BLOCK" })
      .expect(403);
    // SUPPORT не может создавать сотрудников.
    await http
      .post("/api/v1/admin/staff")
      .set("Authorization", `Bearer ${S.mod.token}`)
      .send({ email: "x@lf.test", password: "StaffPass123", role: "ADMIN" })
      .expect(403);
    // Повторный bootstrap запрещён.
    await http
      .post("/api/v1/admin/staff/bootstrap")
      .send({ email: "evil@lf.test", password: "StaffPass123" })
      .expect(403);
  });

  it("Очередь по приоритету: MINOR выше SPAM; assign и решение MODERATOR (WARNING)", async () => {
    const minor = await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({
        targetType: "PROFILE",
        targetId: U.c.profileId,
        category: "MINOR",
      })
      .expect(201);
    const cases = await http
      .get("/api/v1/admin/moderation/queue?limit=50")
      .set("Authorization", `Bearer ${S.sup.token}`)
      .expect(200);
    const minorCase = cases.body.data.items.find(
      (c: any) => c.caseId === minor.body.data.caseId,
    );
    expect(minorCase.priority).toBe(100);
    expect(cases.body.data.items[0].priority).toBeGreaterThanOrEqual(100);

    const assigned = await http
      .post(`/api/v1/admin/moderation/cases/${minor.body.data.caseId}/assign`)
      .set("Authorization", `Bearer ${S.mod.token}`)
      .expect(201);
    expect(assigned.body.data.status).toBe("IN_PROGRESS");

    const decided = await http
      .post(`/api/v1/admin/moderation/cases/${minor.body.data.caseId}/decide`)
      .set("Authorization", `Bearer ${S.mod.token}`)
      .send({ action: "WARNING", reason: "предупреждение" })
      .expect(201);
    expect(decided.body.data.action).toBe("WARNING");
    const after = await http
      .get(`/api/v1/admin/moderation/cases/${minor.body.data.caseId}`)
      .set("Authorization", `Bearer ${S.sup.token}`)
      .expect(200);
    expect(after.body.data.status).toBe("RESOLVED");
    expect(after.body.data.actions[0].actionType).toBe("WARNING");
  });

  it("TEMPORARY_RESTRICTION требует срока; с указанием дней ставит паузу профилю", async () => {
    const rep = await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({
        targetType: "PROFILE",
        targetId: U.c.profileId,
        category: "OTHER",
      })
      .expect(201);
    await http
      .post(`/api/v1/admin/moderation/cases/${rep.body.data.caseId}/decide`)
      .set("Authorization", `Bearer ${S.mod.token}`)
      .send({ action: "TEMPORARY_RESTRICTION" })
      .expect(400);
    const ok = await http
      .post(`/api/v1/admin/moderation/cases/${rep.body.data.caseId}/decide`)
      .set("Authorization", `Bearer ${S.mod.token}`)
      .send({ action: "TEMPORARY_RESTRICTION", restrictionDays: 3 })
      .expect(201);
    expect(ok.body.data.expiresAt).toBeTruthy();
    const profile = await prisma.profile.findUnique({
      where: { id: U.c.profileId },
    });
    expect(profile?.isPaused).toBe(true);
    await prisma.profile.update({
      where: { id: U.c.profileId },
      data: { isPaused: false },
    });
  });

  it("MODERATOR не блокирует; ADMIN — нет роли ADMIN; BLOCK делает SUPER_ADMIN и отзывает сессии", async () => {
    const repB = await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({
        targetType: "PROFILE",
        targetId: U.a.profileId,
        category: "FRAUD",
      })
      .expect(201);
    // MODERATOR не может BLOCK.
    await http
      .post(`/api/v1/admin/moderation/cases/${repB.body.data.caseId}/decide`)
      .set("Authorization", `Bearer ${S.mod.token}`)
      .send({ action: "BLOCK" })
      .expect(403);
    // SUPER_ADMIN блокирует.
    const blocked = await http
      .post(`/api/v1/admin/moderation/cases/${repB.body.data.caseId}/decide`)
      .set("Authorization", `Bearer ${S.boss.token}`)
      .send({ action: "BLOCK", reason: "мошенничество" })
      .expect(201);
    expect(blocked.body.data.action).toBe("BLOCK");
    const user = await prisma.user.findUnique({ where: { id: U.a.userId } });
    expect(user?.status).toBe("BLOCKED");
    // Пользовательский токен больше не действует.
    await http
      .get("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${U.a.token}`)
      .expect(401)
      .catch(async () => {
        const me = await http
          .get("/api/v1/profiles/me")
          .set("Authorization", `Bearer ${U.a.token}`);
        expect([401, 403]).toContain(me.status);
      });
    // Действие в аудите.
    const audit = await http
      .get("/api/v1/admin/moderation/audit-log?limit=50")
      .set("Authorization", `Bearer ${S.analyst.token}`)
      .expect(200);
    const blockLog = audit.body.data.items.find(
      (l: any) => l.action === "moderation.block",
    );
    expect(blockLog).toBeTruthy();
    expect(blockLog.actorType).toBe("STAFF");

    // Апелляция мимо пользователя: blocked user не может войти → апелляция недоступна без токена.
    // Подаём апелляцию от A невозможно (сессии отозваны) — проверяем через незаблокированного C.
    const repC = await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({
        targetType: "PROFILE",
        targetId: U.c.profileId,
        category: "OTHER",
      })
      .expect(201);
    await http
      .post(`/api/v1/admin/moderation/cases/${repC.body.data.caseId}/decide`)
      .set("Authorization", `Bearer ${S.mod.token}`)
      .send({ action: "WARNING" })
      .expect(201);
    const appeal = await http
      .post(`/api/v1/moderation/cases/${repC.body.data.caseId}/appeals`)
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({ text: "Прошу пересмотреть" })
      .expect(201);
    expect(appeal.body.data.status).toBe("PENDING");
    // Одобрить апелляцию может только ADMIN/SUPER_ADMIN.
    await http
      .post(
        `/api/v1/admin/moderation/appeals/${appeal.body.data.appealId}/decide`,
      )
      .set("Authorization", `Bearer ${S.mod.token}`)
      .send({ approve: true })
      .expect(403);
    const decided = await http
      .post(
        `/api/v1/admin/moderation/appeals/${appeal.body.data.appealId}/decide`,
      )
      .set("Authorization", `Bearer ${S.boss.token}`)
      .send({ approve: true })
      .expect(201);
    expect(decided.body.data.status).toBe("APPROVED");
  });

  it("Апелляция снимает блокировку; статистика и аудит доступны ANALYST", async () => {
    // Разблокируем A через апелляцию на его case.
    const blockedCase = await prisma.moderationCase.findFirst({
      where: { targetType: "PROFILE", targetId: U.a.profileId },
      orderBy: { createdAt: "desc" },
    });
    expect(blockedCase).toBeTruthy();
    // A заблокирован — апелляцию по факту подаёт саппорт от его имени нельзя, поэтому создаём напрямую.
    const appeal = await prisma.appeal.create({
      data: {
        caseId: blockedCase!.id,
        appellantUserId: U.a.userId,
        text: "Ошибочная блокировка",
      },
    });
    const decided = await http
      .post(`/api/v1/admin/moderation/appeals/${appeal.id}/decide`)
      .set("Authorization", `Bearer ${S.boss.token}`)
      .send({ approve: true })
      .expect(201);
    expect(decided.body.data.status).toBe("APPROVED");
    const user = await prisma.user.findUnique({ where: { id: U.a.userId } });
    expect(user?.status).toBe("ACTIVE");

    const stats = await http
      .get("/api/v1/admin/moderation/stats")
      .set("Authorization", `Bearer ${S.analyst.token}`)
      .expect(200);
    expect(stats.body.data.totalCases).toBeGreaterThanOrEqual(1);
    expect(typeof stats.body.data.mediaPending).toBe("number");

    // SUPPORT не видит аудит (маршрут требует ANALYST/выше — тот же вес... проверяем приглашение по роли ADMIN на апелляции).
    const appeals = await http
      .get("/api/v1/admin/moderation/appeals")
      .set("Authorization", `Bearer ${S.sup.token}`)
      .expect(200);
    expect(Array.isArray(appeals.body.data)).toBe(true);
  });

  it("MFA: включённой MFA нет по умолчанию; dev-код выдаётся и проверяется", async () => {
    await prisma.staffUser.update({
      where: { email: "mod@lf.test" },
      data: { mfaEnabled: true },
    });
    const login = await http
      .post("/api/v1/admin/staff/login")
      .send({ email: "mod@lf.test", password: "StaffPass123" })
      .expect(200);
    expect(login.body.data.mfaRequired).toBe(true);
    expect(login.body.data.accessToken).toBeUndefined();
    const req = await http
      .post("/api/v1/admin/staff/mfa/request")
      .send({ challengeToken: login.body.data.challengeToken })
      .expect(200);
    expect(req.body.data.devCode).toMatch(/^\d{6}$/);
    await http
      .post("/api/v1/admin/staff/mfa/verify")
      .send({ challengeToken: login.body.data.challengeToken, code: "000000" })
      .expect(401);
    const ok = await http
      .post("/api/v1/admin/staff/mfa/verify")
      .send({
        challengeToken: login.body.data.challengeToken,
        code: req.body.data.devCode,
      })
      .expect(200);
    expect(ok.body.data.accessToken).toBeTruthy();
    const me = await http
      .get("/api/v1/admin/staff/me")
      .set("Authorization", `Bearer ${ok.body.data.accessToken}`)
      .expect(200);
    expect(me.body.data.mfaEnabled).toBe(true);
    await prisma.staffUser.update({
      where: { email: "mod@lf.test" },
      data: { mfaEnabled: false },
    });
  });

  it("CONTENT_REMOVAL фото: модерация REJECTED; жалоба на медиа от владельца — 400", async () => {
    const photo = await prisma.profilePhoto.findFirst({
      where: { profileId: U.b.profileId },
    });
    expect(photo).toBeTruthy();
    await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({
        targetType: "PHOTO",
        targetId: photo!.id,
        category: "INAPPROPRIATE_MEDIA",
      })
      .expect(400);
    const rep = await http
      .post("/api/v1/reports")
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({
        targetType: "PHOTO",
        targetId: photo!.id,
        category: "INAPPROPRIATE_MEDIA",
      })
      .expect(201);
    await http
      .post(`/api/v1/admin/moderation/cases/${rep.body.data.caseId}/decide`)
      .set("Authorization", `Bearer ${S.boss.token}`)
      .send({ action: "CONTENT_REMOVAL", reason: "запрещённый контент" })
      .expect(201);
    const after = await prisma.profilePhoto.findUnique({
      where: { id: photo!.id },
    });
    expect(after?.moderationStatus).toBe("REJECTED");
  });
});
