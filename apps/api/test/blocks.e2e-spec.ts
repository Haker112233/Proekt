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

describeDb("Blocks (e2e, PostgreSQL)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const phones = ["+79994000001", "+79994000002"];

  const cleanup = async () => {
    const users = await prisma.user.findMany({
      where: { phoneNormalized: { in: phones } },
      select: { id: true, profile: { select: { id: true } } },
    });
    const profileIds = users
      .map((u) => u.profile?.id)
      .filter((x): x is string => Boolean(x));
    if (profileIds.length) {
      const chats = await prisma.chatMember.findMany({
        where: { profileId: { in: profileIds } },
        select: { chatId: true },
      });
      const chatIds = [...new Set(chats.map((c) => c.chatId))];
      await prisma.block.deleteMany({
        where: { blockerProfileId: { in: profileIds } },
      });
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
    if (users.length)
      await prisma.user.deleteMany({
        where: { id: { in: users.map((u) => u.id) } },
      });
  };

  beforeAll(async () => {
    process.env.DEV_EXPOSE_SMS_CODE = "true";
    process.env.MEDIA_LOCAL_DIR = "/tmp/loveface-media-blocks-e2e";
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
    await cleanup();
  }, 120000);

  afterAll(async () => {
    await cleanup();
    await app?.close();
  }, 30000);

  const makeUser = async (
    index: number,
    name: string,
    gender: "MALE" | "FEMALE",
  ) => {
    const phone = phones[index];
    const first = await http
      .post("/api/v1/auth/phone/request-code")
      .send({ phone, purpose: "REGISTRATION" })
      .expect(201);
    const reg = await http
      .post("/api/v1/auth/register/email")
      .send({
        email: `blocks-${index}@test.local`,
        password: "Passw0rd!",
        phone,
        phoneCode: first.body.data.devCode,
        birthDate: "1990-05-05",
      })
      .expect(201);
    const token = reg.body.data.tokens.accessToken as string;
    await http
      .patch("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ displayName: name, gender, cityName: "Москва" })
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
    return { token, profileId: me.body.data.profile.id as string };
  };

  it("блокировка разрывает ленту, лайки и чат; снятие блокировки возвращает ленту", async () => {
    const a = await makeUser(0, "Алиса", "FEMALE");
    const b = await makeUser(1, "Борис", "MALE");

    // До блокировки: взаимные лайки → мэтч и чат.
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
    await http
      .get(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${a.token}`)
      .expect(200);

    // Блокировка A → B.
    const blocked = await http
      .post("/api/v1/blocks")
      .set("Authorization", `Bearer ${a.token}`)
      .send({ profileId: b.profileId, reason: "спам" })
      .expect(201);
    expect(blocked.body.data.blocked).toBe(true);

    // Повторная блокировка — 409, блокировка себя — 400.
    await http
      .post("/api/v1/blocks")
      .set("Authorization", `Bearer ${a.token}`)
      .send({ profileId: b.profileId })
      .expect(409);
    await http
      .post("/api/v1/blocks")
      .set("Authorization", `Bearer ${a.token}`)
      .send({ profileId: a.profileId })
      .expect(400);

    // Чат закрыт обеим сторонам.
    await http
      .get(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${a.token}`)
      .expect(403);
    await http
      .get(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${b.token}`)
      .expect(403);

    // Лента B не показывает A; список блокировок A содержит B.
    const feed = await http
      .get("/api/v1/discovery/feed?limit=50")
      .set("Authorization", `Bearer ${b.token}`)
      .expect(200);
    expect(
      (feed.body.data.items as Array<{ profileId: string }>).some(
        (c) => c.profileId === a.profileId,
      ),
    ).toBe(false);
    const list = await http
      .get("/api/v1/blocks")
      .set("Authorization", `Bearer ${a.token}`)
      .expect(200);
    expect(list.body.data.some((x: any) => x.profileId === b.profileId)).toBe(
      true,
    );

    // Новый лайк заблокированного — 404/409 (цель недоступна), не создаёт данных.
    const likeAttempt = await http
      .post("/api/v1/likes")
      .set("Authorization", `Bearer ${b.token}`)
      .send({ targetProfileId: a.profileId });
    expect([400, 403, 404, 409]).toContain(likeAttempt.status);

    // Снятие блокировки: лента возвращается, чат снова доступен (мэтч не дублировался).
    await http
      .delete(`/api/v1/blocks/${b.profileId}`)
      .set("Authorization", `Bearer ${a.token}`)
      .expect(200);
    const feedAfter = await http
      .get("/api/v1/discovery/feed?limit=50")
      .set("Authorization", `Bearer ${b.token}`)
      .expect(200);
    expect(
      (feedAfter.body.data.items as Array<{ profileId: string }>).some(
        (c) => c.profileId === a.profileId,
      ),
    ).toBe(true);
    await http
      .get(`/api/v1/chats/${chatId}/messages`)
      .set("Authorization", `Bearer ${a.token}`)
      .expect(200);
    const matches = await prisma.match.count({
      where: {
        OR: [
          { profileAId: a.profileId, profileBId: b.profileId },
          { profileAId: b.profileId, profileBId: a.profileId },
        ],
      },
    });
    expect(matches).toBe(1);

    // Снятие несуществующей блокировки — 404.
    await http
      .delete(`/api/v1/blocks/${b.profileId}`)
      .set("Authorization", `Bearer ${a.token}`)
      .expect(404);
  }, 120000);
});
