import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { AppModule } from "../src/app.module";
import { HttpExceptionFilter } from "../src/common/filters/http-exception.filter";
import { ResponseInterceptor } from "../src/common/interceptors/response.interceptor";
import { NotificationsService } from "../src/modules/notifications/notifications.service";
import { PushProvider } from "../src/modules/notifications/push.provider";
import { PrismaService } from "../src/prisma/prisma.service";

const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;

const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(32, 1),
]);
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

describeDb("Notifications (e2e, PostgreSQL)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let push: PushProvider;
  let svc: NotificationsService;
  let http: ReturnType<typeof request>;
  const U: Record<
    string,
    { token: string; profileId: string; userId: string }
  > = {};
  let chatId = "";

  const makeUser = async (
    tag: string,
    name: string,
    gender: "MALE" | "FEMALE",
  ) => {
    const phone = `+79997${tag.padStart(6, "0")}`.slice(0, 14);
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
        email: `notif-${tag}@test.local`,
        password: "Passw0rd!",
        phone,
        phoneCode: code,
        birthDate: "1990-05-05",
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
        bio: "Профиль для тестов уведомлений",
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
    const profile = await http
      .get("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    return { token, profileId: profile.body.data.profile.id as string, userId };
  };

  beforeAll(async () => {
    process.env.DEV_EXPOSE_SMS_CODE = "true";
    process.env.MEDIA_LOCAL_DIR = "/tmp/loveface-media-test";
    process.env.PUSH_DEV_MODE = "true";
    process.env.PUSH_DEV_CAPTURE = "true";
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
    push = app.get(PushProvider);
    svc = app.get(NotificationsService);
    http = request(app.getHttpServer());

    const phones = ["+79997000001", "+79997000002", "+79997000003"];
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
    if (staleUsers.length) {
      await prisma.notification
        .deleteMany({ where: { userId: { in: staleUsers } } })
        .catch(() => undefined);
      await prisma.pushToken
        .deleteMany({ where: { userId: { in: staleUsers } } })
        .catch(() => undefined);
      await prisma.userDevice
        .deleteMany({ where: { userId: { in: staleUsers } } })
        .catch(() => undefined);
    }
    await prisma.user.deleteMany({
      where: { phoneNormalized: { in: phones } },
    });
    await prisma.phoneVerification.deleteMany({});

    U.a = await makeUser("1", "Нина", "FEMALE");
    U.b = await makeUser("2", "Олег", "MALE");
    U.c = await makeUser("3", "Пётр", "MALE");

    // B лайкает A → NEW_LIKE у A; A лайкает B → мэтч + чат (MATCH у обоих).
    await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({ targetProfileId: U.a.profileId })
      .expect(201);
    const m = await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ targetProfileId: U.b.profileId })
      .expect(201);
    chatId = m.body.data.chatId as string;

    // Устройство B — чтобы NEW_MESSAGE имел куда «пушить» (dev-драйвер с захватом payload).
    await http
      .post("/api/v1/notifications/devices")
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({
        platform: "IOS_APNS",
        deviceIdentifierHash: HASH_A,
        deviceName: "iPhone B",
        pushToken: "tok-b-1",
        isPrimary: true,
      })
      .expect(201);
  }, 120000);

  afterAll(async () => {
    delete process.env.PUSH_DEV_MODE;
    delete process.env.PUSH_DEV_CAPTURE;
    await app?.close();
  }, 30000);

  it("Лайк создаёт NEW_LIKE с группировкой, мэтч — MATCH обоим", async () => {
    const likes = await http
      .get("/api/v1/notifications?unreadOnly=true")
      .set("Authorization", `Bearer ${U.a.token}`)
      .expect(200);
    const types = likes.body.data.items.map((n: any) => n.type);
    expect(types).toContain("NEW_LIKE");
    expect(types).toContain("MATCH");

    // Ещё один лайк от C → та же группировка NEW_LIKE (dedupe), счётчик растёт.
    await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({ targetProfileId: U.a.profileId })
      .expect(201);
    const again = await http
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${U.a.token}`)
      .expect(200);
    const likeNotes = again.body.data.items.filter(
      (n: any) => n.type === "NEW_LIKE",
    );
    expect(likeNotes).toHaveLength(1);
    expect(likeNotes[0].payload.count).toBe("2");
  });

  it("Новое сообщение создаёт NEW_MESSAGE без текста в payload", async () => {
    await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({
        type: "TEXT",
        text: "Секретный текст в уведомлении не должен появиться",
        clientMessageId: "notif-msg-1",
      })
      .expect(201);
    const res = await http
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${U.b.token}`)
      .expect(200);
    const msgNote = res.body.data.items.find(
      (n: any) => n.type === "NEW_MESSAGE",
    );
    expect(msgNote).toBeTruthy();
    expect(msgNote.payload.chatId).toBe(chatId);
    expect(JSON.stringify(msgNote)).not.toContain("Секретный текст");

    // Push-payload тоже без текста.
    const pushed = push.captured.filter(
      (c) => c.message.data.chatId === chatId,
    );
    expect(pushed.length).toBeGreaterThan(0);
    expect(JSON.stringify(pushed)).not.toContain("Секретный текст");
  });

  it("Mute чата подавляет push, но in-app уведомление остаётся", async () => {
    await http
      .patch(`/api/v1/chats/${chatId}/mute`)
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({ muted: true })
      .expect(200);
    const before = push.captured.length;
    await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({
        type: "TEXT",
        text: "Второе сообщение",
        clientMessageId: "notif-msg-2",
      })
      .expect(201);
    expect(push.captured.length).toBe(before);
    const res = await http
      .get("/api/v1/notifications?unreadOnly=true")
      .set("Authorization", `Bearer ${U.b.token}`)
      .expect(200);
    expect(
      res.body.data.items.filter((n: any) => n.type === "NEW_MESSAGE").length,
    ).toBeGreaterThanOrEqual(2);
    await http
      .patch(`/api/v1/chats/${chatId}/mute`)
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({ muted: false })
      .expect(200);
  });

  it("Отключённый тип блокирует уведомление и push", async () => {
    await http
      .patch("/api/v1/notifications/preferences")
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({ newLikeEnabled: false })
      .expect(200);
    const before = push.captured.length;
    const created = await svc.notify({
      userId: U.c.userId,
      type: "NEW_LIKE",
      payload: { fromProfileId: U.a.profileId },
    });
    expect(created).toBeNull();
    expect(push.captured.length).toBe(before);
    // SECURITY всегда доставляется, даже с выключенными типами.
    const sec = await svc.notify({
      userId: U.c.userId,
      type: "SECURITY",
      payload: { action: "login" },
      security: true,
    });
    expect(sec).toBeTruthy();
    await http
      .patch("/api/v1/notifications/preferences")
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({ newLikeEnabled: true })
      .expect(200);
  });

  it("SECURITY игнорирует DND и mute, обычное уведомление — нет", async () => {
    const now = new Date();
    const msk = new Date(now.getTime() + 3 * 3600 * 1000);
    const start = `${String((msk.getUTCHours() + 23) % 24).padStart(2, "0")}:00`;
    const end = `${String((msk.getUTCHours() + 1) % 24).padStart(2, "0")}:59`;
    await http
      .patch("/api/v1/notifications/preferences")
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({
        doNotDisturbEnabled: true,
        doNotDisturbStart: start,
        doNotDisturbEnd: end,
      })
      .expect(201)
      .catch(async () => {
        await http
          .patch("/api/v1/notifications/preferences")
          .set("Authorization", `Bearer ${U.c.token}`)
          .send({
            doNotDisturbEnabled: true,
            doNotDisturbStart: start,
            doNotDisturbEnd: end,
          })
          .expect(200);
      });

    // Регистрируем устройство C с токеном, чтобы push вообще был возможен.
    const dev = await http
      .post("/api/v1/notifications/devices")
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({
        platform: "IOS_APNS",
        deviceIdentifierHash: HASH_A,
        deviceName: "iPhone C",
        pushToken: "tok-c-1",
        isPrimary: true,
      })
      .expect(201);
    expect(dev.body.data.deviceId).toBeTruthy();
    expect(dev.body.data.isPrimary).toBe(true);

    const before = push.captured.length;
    await svc.notify({
      userId: U.c.userId,
      type: "SYSTEM",
      payload: { text: "system" },
    });
    expect(push.captured.length).toBe(before); // DND подавил push

    const sec = await svc.notify({
      userId: U.c.userId,
      type: "SECURITY",
      payload: { action: "password_changed" },
      security: true,
    });
    expect(sec).toBeTruthy();
    const secPush = push.captured
      .slice(before)
      .filter((c) => c.message.data.notificationId === sec!.id);
    expect(secPush).toHaveLength(1); // безопасность пробила DND
    expect(secPush[0].message.highPriority).toBe(true);

    // in-app уведомление при DND всё равно есть.
    const res = await http
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${U.c.token}`)
      .expect(200);
    expect(
      res.body.data.items.some((n: any) => n.payload.text === "system"),
    ).toBe(true);

    await http
      .patch("/api/v1/notifications/preferences")
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({ doNotDisturbEnabled: false })
      .expect(200);
  });

  it("Устройства: основное устройство единственно, токены не раскрываются, отзыв работает", async () => {
    await http
      .post("/api/v1/notifications/devices")
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({
        platform: "ANDROID_FCM",
        deviceIdentifierHash: HASH_B,
        deviceName: "Pixel",
        pushToken: "tok-c-2",
        isPrimary: true,
      })
      .expect(201);
    const list = await http
      .get("/api/v1/notifications/devices")
      .set("Authorization", `Bearer ${U.c.token}`)
      .expect(200);
    const primaries = list.body.data.filter((d: any) => d.isPrimary);
    expect(primaries).toHaveLength(1);
    expect(primaries[0].deviceName).toBe("Pixel");
    expect(JSON.stringify(list.body.data)).not.toContain("tok-c-");

    const revoke = await http
      .delete(`/api/v1/notifications/devices/${primaries[0].id}`)
      .set("Authorization", `Bearer ${U.c.token}`)
      .expect(200);
    expect(revoke.body.data.revoked).toBe(true);
    const after = await http
      .get("/api/v1/notifications/devices")
      .set("Authorization", `Bearer ${U.c.token}`)
      .expect(200);
    expect(
      after.body.data.find((d: any) => d.deviceName === "Pixel"),
    ).toBeUndefined();
    const token = await prisma.pushToken.findUnique({
      where: { token: "tok-c-2" },
    });
    expect(token?.revokedAt).toBeTruthy();

    // Чужое устройство отозвать нельзя.
    await http
      .delete(`/api/v1/notifications/devices/${after.body.data[0].id}`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .expect(404);
  });

  it("Счётчики, прочтение одного и всех, пагинация по cursor", async () => {
    const counts = await http
      .get("/api/v1/notifications/unread-counts")
      .set("Authorization", `Bearer ${U.b.token}`)
      .expect(200);
    expect(counts.body.data.total).toBeGreaterThan(0);
    const list = await http
      .get("/api/v1/notifications?limit=1")
      .set("Authorization", `Bearer ${U.b.token}`)
      .expect(200);
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.nextCursor).toBeTruthy();
    const page2 = await http
      .get(
        `/api/v1/notifications?limit=1&cursor=${encodeURIComponent(list.body.data.nextCursor)}`,
      )
      .set("Authorization", `Bearer ${U.b.token}`)
      .expect(200);
    expect(page2.body.data.items[0].id).not.toBe(list.body.data.items[0].id);

    const read = await http
      .post(`/api/v1/notifications/${list.body.data.items[0].id}/read`)
      .set("Authorization", `Bearer ${U.b.token}`)
      .expect(201);
    expect(read.body.data.isRead).toBe(true);
    // Чужое уведомление прочитать нельзя.
    await http
      .post(`/api/v1/notifications/${list.body.data.items[0].id}/read`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .expect(404);

    const all = await http
      .post("/api/v1/notifications/read-all")
      .set("Authorization", `Bearer ${U.b.token}`)
      .expect(201);
    expect(all.body.data.updated).toBeGreaterThanOrEqual(1);
    const zero = await http
      .get("/api/v1/notifications/unread-counts")
      .set("Authorization", `Bearer ${U.b.token}`)
      .expect(200);
    expect(zero.body.data.total).toBe(0);
  });

  it("Валидация: DND-время в формате HH:MM, хеш устройства hex", async () => {
    await http
      .patch("/api/v1/notifications/preferences")
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ doNotDisturbStart: "25:00" })
      .expect(400);
    await http
      .post("/api/v1/notifications/devices")
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ platform: "IOS_APNS", deviceIdentifierHash: "not-a-hex" })
      .expect(400);
  });
});
