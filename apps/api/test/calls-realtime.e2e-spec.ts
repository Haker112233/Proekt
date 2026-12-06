import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { io, Socket } from "socket.io-client";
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

describeDb("Calls & realtime (e2e, PostgreSQL)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let baseUrl = "";
  const U: Record<string, { token: string; profileId: string }> = {};
  const sockets: Socket[] = [];
  let chatId = "";

  const makeUser = async (
    tag: string,
    name: string,
    gender: "MALE" | "FEMALE",
  ) => {
    const phone = `+79996${tag.padStart(6, "0")}`.slice(0, 14);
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
        email: `call-${tag}@test.local`,
        password: "Passw0rd!",
        phone,
        phoneCode: code,
        birthDate: "1991-03-03",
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
        bio: "Профиль для тестов звонков и realtime",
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
    return { token, profileId: profile.body.data.profile.id as string };
  };

  const connect = (token: string | null): Promise<Socket> =>
    new Promise((resolve, reject) => {
      const socket = io(`${baseUrl}/ws`, {
        transports: ["websocket"],
        auth: token ? { token } : {},
        reconnection: false,
        timeout: 5000,
      });
      sockets.push(socket);
      const t = setTimeout(() => reject(new Error("ws connect timeout")), 6000);
      socket.on("connect", () => {
        clearTimeout(t);
        resolve(socket);
      });
      socket.on("connect_error", (e) => {
        clearTimeout(t);
        reject(e);
      });
    });

  const waitEvent = <T = any>(
    socket: Socket,
    event: string,
    ms = 5000,
  ): Promise<T> =>
    new Promise((resolve, reject) => {
      const t = setTimeout(
        () => reject(new Error(`timeout waiting ${event}`)),
        ms,
      );
      socket.once(event, (data: T) => {
        clearTimeout(t);
        resolve(data);
      });
    });

  beforeAll(async () => {
    process.env.DEV_EXPOSE_SMS_CODE = "true";
    process.env.MEDIA_LOCAL_DIR = "/tmp/loveface-media-test";
    delete process.env.LIVEKIT_API_KEY;
    delete process.env.LIVEKIT_API_SECRET;
    delete process.env.LIVEKIT_URL;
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
    await app.listen(0, "127.0.0.1");
    const addr = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    const phones = ["+79996000001", "+79996000002", "+79996000003"];
    // Изоляция: эти пользователи могли встречаться в предыдущих прогонах — чистим всё,
    // что ссылается на них (мэтчи с уникальным likeAId). Тесты прочих файлов используют
    // другие диапазоны телефонов, поэтому бьём только по своим профилям.
    const stale = await prisma.user.findMany({
      where: { phoneNormalized: { in: phones } },
      select: { profile: { select: { id: true } } },
    });
    const staleProfiles = stale
      .map((u) => u.profile?.id)
      .filter((id): id is string => Boolean(id));
    if (staleProfiles.length) {
      const chats = await prisma.chatMember.findMany({
        where: { profileId: { in: staleProfiles } },
        select: { chatId: true },
      });
      const chatIds = [...new Set(chats.map((c) => c.chatId))];
      await prisma.callSession.deleteMany({
        where: { chatId: { in: chatIds } },
      });
      await prisma.callConsent.deleteMany({
        where: { chatId: { in: chatIds } },
      });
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
    await prisma.user.deleteMany({
      where: { phoneNormalized: { in: phones } },
    });
    await prisma.phoneVerification.deleteMany({});
    await prisma.callSession.deleteMany({});
    await prisma.callConsent.deleteMany({});

    U.a = await makeUser("1", "Алиса", "FEMALE");
    U.b = await makeUser("2", "Борис", "MALE");
    U.c = await makeUser("3", "Виктор", "MALE");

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
    expect(chatId).toBeTruthy();
  }, 120000);

  afterAll(async () => {
    for (const s of sockets) s.disconnect();
    await app?.close();
  }, 30000);

  it("WS: соединение без токена отклоняется", async () => {
    const err = await new Promise<{ code: string }>((resolve, reject) => {
      const socket = io(`${baseUrl}/ws`, {
        transports: ["websocket"],
        reconnection: false,
        timeout: 5000,
      });
      sockets.push(socket);
      const t = setTimeout(() => reject(new Error("no auth error")), 6000);
      // auth.error может прийти до установки обработчика — ловим и через connect_error.
      socket.on("auth.error", (e: { code: string }) => {
        clearTimeout(t);
        resolve(e);
      });
      socket.on("connect_error", (e: Error) => {
        clearTimeout(t);
        resolve({ code: e.message });
      });
    });
    expect(err.code).toBe("UNAUTHORIZED");
  });

  it("WS: соединение с валидным токеном и ping", async () => {
    const s = await connect(U.a.token);
    expect(s.connected).toBe(true);
    const pong = await new Promise<any>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("no pong")), 5000);
      s.emit("ping", {}, (ack: any) => {
        clearTimeout(t);
        resolve(ack);
      });
    });
    expect(pong.pong).toBeTruthy();
  });

  it("WS: typing доставляется собеседнику, чужой чат — FORBIDDEN", async () => {
    const sa = await connect(U.a.token);
    const sb = await connect(U.b.token);
    const incoming = waitEvent(sb, "chat.typing");
    const ack = await new Promise<any>((resolve) =>
      sa.emit("chat.typing", { chatId, eventId: "evt-1" }, resolve),
    );
    expect(ack.ok).toBe(true);
    const evt = await incoming;
    expect(evt.payload.chatId).toBe(chatId);
    expect(evt.payload.fromProfileId).toBe(U.a.profileId);

    const dup = await new Promise<any>((resolve) =>
      sa.emit("chat.typing", { chatId, eventId: "evt-1" }, resolve),
    );
    expect(dup.duplicate).toBe(true);

    const sc = await connect(U.c.token);
    const denied = await new Promise<any>((resolve) =>
      sc.emit("chat.typing", { chatId, eventId: "evt-9" }, resolve),
    );
    expect(denied.ok).toBe(false);
    expect(denied.code).toBe("FORBIDDEN");
  });

  it("WS: новое сообщение событие message.created у собеседника", async () => {
    const sa = await connect(U.a.token);
    const sb = await connect(U.b.token);
    const incoming = waitEvent(sb, "message.created");
    const res = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({
        type: "TEXT",
        text: "Привет по сокетам",
        clientMessageId: "ws-msg-1",
      })
      .expect(201);
    const evt = await incoming;
    expect(evt.payload.id).toBe(res.body.data.message.id);
    expect(evt.payload.text).toBe("Привет по сокетам");
    void sa;
  });

  it("Согласие: звонок запрещён без согласия обоих", async () => {
    const res = await http
      .get(`/api/v1/chats/${chatId}/call-consents`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .expect(200);
    expect(res.body.data.canCall).toBe(false);
    expect(res.body.data.myStatus).toBe("UNKNOWN");

    await http
      .post(`/api/v1/chats/${chatId}/call-consent`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ granted: true })
      .expect(201);
    const blocked = await http
      .post(`/api/v1/chats/${chatId}/calls`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ type: "AUDIO" })
      .expect(403);
    expect(blocked.body.error.code).toBe("FORBIDDEN");

    // Не участник чата не может дать согласие.
    await http
      .post(`/api/v1/chats/${chatId}/call-consent`)
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({ granted: true })
      .expect(404);
  });

  it("Звонок: при согласии обоих создаётся сессия, но без LiveKit токен не выдаётся", async () => {
    await http
      .post(`/api/v1/chats/${chatId}/call-consent`)
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({ granted: true })
      .expect(201);
    const consents = await http
      .get(`/api/v1/chats/${chatId}/call-consents`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .expect(200);
    expect(consents.body.data.myStatus).toBe("GRANTED");
    expect(consents.body.data.peerStatus).toBe("GRANTED");
    expect(consents.body.data.livekitConfigured).toBe(false);

    const start = await http
      .post(`/api/v1/chats/${chatId}/calls`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ type: "VIDEO" })
      .expect(201);
    expect(start.body.data.status).toBe("REQUESTED");
    expect(start.body.data.token).toBeNull();
    const callId = start.body.data.callId as string;

    const tokenReq = await http
      .get(`/api/v1/calls/${callId}/token`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .expect(503);
    expect(tokenReq.body.error.code).toBe("PROVIDER_NOT_CONFIGURED");

    // Принять может только получатель.
    await http
      .post(`/api/v1/calls/${callId}/accept`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .expect(403);
    const accepted = await http
      .post(`/api/v1/calls/${callId}/accept`)
      .set("Authorization", `Bearer ${U.b.token}`)
      .expect(201);
    expect(accepted.body.data.status).toBe("ACCEPTED");
    expect(accepted.body.data.token).toBeNull();

    const ended = await http
      .post(`/api/v1/calls/${callId}/finish`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ status: "ENDED" })
      .expect(201);
    expect(ended.body.data.status).toBe("ENDED");

    const history = await http
      .get(`/api/v1/chats/${chatId}/calls`)
      .set("Authorization", `Bearer ${U.b.token}`)
      .expect(200);
    expect(Array.isArray(history.body.data)).toBe(true);
    expect(history.body.data[0].id).toBe(callId);
    expect(history.body.data[0].status).toBe("ENDED");
  });

  it("Звонок: отмена только инициатором, отзыв согласия блокирует новые звонки", async () => {
    const start = await http
      .post(`/api/v1/chats/${chatId}/calls`)
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({ type: "AUDIO" })
      .expect(201);
    const callId = start.body.data.callId as string;

    await http
      .post(`/api/v1/calls/${callId}/finish`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ status: "CANCELLED" })
      .expect(403);
    await http
      .post(`/api/v1/calls/${callId}/finish`)
      .set("Authorization", `Bearer ${U.c.token}`)
      .send({ status: "CANCELLED" })
      .expect(404);
    const cancelled = await http
      .post(`/api/v1/calls/${callId}/finish`)
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({ status: "CANCELLED" })
      .expect(201);
    expect(cancelled.body.data.status).toBe("CANCELLED");

    await http
      .post(`/api/v1/chats/${chatId}/call-consent`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ granted: false })
      .expect(201);
    const consents = await http
      .get(`/api/v1/chats/${chatId}/call-consents`)
      .set("Authorization", `Bearer ${U.b.token}`)
      .expect(200);
    expect(consents.body.data.peerStatus).toBe("REVOKED");
    expect(consents.body.data.canCall).toBe(false);
    const blocked = await http
      .post(`/api/v1/chats/${chatId}/calls`)
      .set("Authorization", `Bearer ${U.b.token}`)
      .send({ type: "AUDIO" })
      .expect(403);
    expect(blocked.body.error.code).toBe("FORBIDDEN");

    // Восстанавливаем согласие.
    await http
      .post(`/api/v1/chats/${chatId}/call-consent`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ granted: true })
      .expect(201);
  });

  it("Ливкит-токен: при настроенных ключах выдаётся JWT без секрета", async () => {
    process.env.LIVEKIT_API_KEY = "devkey";
    process.env.LIVEKIT_API_SECRET = "devsecret_devsecret_devsecret_1234";
    process.env.LIVEKIT_URL = "ws://livekit.local:7880";
    try {
      const start = await http
        .post(`/api/v1/chats/${chatId}/calls`)
        .set("Authorization", `Bearer ${U.a.token}`)
        .send({ type: "VIDEO" })
        .expect(201);
      const callId = start.body.data.callId as string;
      expect(start.body.data.token).toBeTruthy();
      expect(JSON.stringify(start.body.data)).not.toContain("devsecret");

      const tok = await http
        .get(`/api/v1/calls/${callId}/token`)
        .set("Authorization", `Bearer ${U.b.token}`)
        .expect(200);
      expect(tok.body.data.token).toBeTruthy();
      expect(tok.body.data.serverUrl).toBe("ws://livekit.local:7880");
      const parts = (tok.body.data.token as string).split(".");
      expect(parts).toHaveLength(3);
      const payload = JSON.parse(
        Buffer.from(parts[1], "base64url").toString("utf8"),
      );
      expect(payload.iss).toBe("devkey");
      expect(payload.sub).toBe(U.b.profileId);
      expect(payload.video.roomJoin).toBe(true);

      // Событие call.incoming получает получатель.
      await http
        .post(`/api/v1/calls/${callId}/finish`)
        .set("Authorization", `Bearer ${U.a.token}`)
        .send({ status: "ENDED" })
        .expect(201);
    } finally {
      delete process.env.LIVEKIT_API_KEY;
      delete process.env.LIVEKIT_API_SECRET;
      delete process.env.LIVEKIT_URL;
    }
  });

  it("Realtime: call.incoming и call.status доставляются через сокет", async () => {
    const sb = await connect(U.b.token);
    const incoming = waitEvent(sb, "call.incoming");
    const start = await http
      .post(`/api/v1/chats/${chatId}/calls`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ type: "AUDIO" })
      .expect(201);
    const evt = await incoming;
    expect(evt.payload.callId).toBe(start.body.data.callId);

    const sa = await connect(U.a.token);
    const statusEvt = waitEvent(sa, "call.status");
    await http
      .post(`/api/v1/calls/${start.body.data.callId}/finish`)
      .set("Authorization", `Bearer ${U.a.token}`)
      .send({ status: "CANCELLED" })
      .expect(201);
    const st = await statusEvt;
    expect(st.payload.status).toBe("CANCELLED");
  });

  it("Аудит: события звонков записаны без ПДн", async () => {
    const logs = await prisma.auditLog.findMany({
      where: { targetType: "call_session" },
    });
    expect(logs.length).toBeGreaterThan(0);
    const raw = JSON.stringify(logs.map((l) => l.metadata));
    expect(raw).not.toContain("@test.local");
    expect(raw).not.toContain("+7999");
  });
});
