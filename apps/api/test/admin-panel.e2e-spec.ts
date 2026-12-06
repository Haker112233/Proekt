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

describeDb("Admin panel API (e2e, PostgreSQL)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let bossToken = "";
  let supportToken = "";
  let adminToken = "";
  let userToken = "";
  let userId = "";

  const makeUser = async (tag: string, name: string) => {
    const phone = `+79999${tag.padStart(6, "0")}`.slice(0, 14);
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
        email: `adm-${tag}@test.local`,
        password: "Passw0rd!",
        phone,
        phoneCode: code,
        birthDate: "1995-06-06",
      })
      .expect(201);
    const token = reg.body.data.tokens.accessToken as string;
    const id = reg.body.data.user.id as string;
    await http
      .patch("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .send({
        displayName: name,
        gender: "MALE",
        cityName: "Москва",
        bio: "Профиль для тестов админ-панели",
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
    return { token, userId: id };
  };

  beforeAll(async () => {
    process.env.DEV_EXPOSE_SMS_CODE = "true";
    process.env.MEDIA_LOCAL_DIR = "/tmp/loveface-media-test";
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

    // Изоляция: staff нельзя удалить, пока на них ссылаются действия модерации
    // (FK Restrict). Чистим цепочку модерации, затем staff, затем своих пользователей.
    await prisma.appeal.deleteMany({});
    await prisma.moderationAction.deleteMany({});
    await prisma.moderationCase.deleteMany({});
    await prisma.report.deleteMany({});
    await prisma.remoteConfig.deleteMany({
      where: { key: { in: ["feeds.radiusKm", "internal.secret"] } },
    });
    await prisma.staffUser.deleteMany({});
    const phones = ["+79999000001"];
    const stale = await prisma.user.findMany({
      where: { phoneNormalized: { in: phones } },
      select: { id: true },
    });
    if (stale.length) {
      await prisma.notification
        .deleteMany({ where: { userId: { in: stale.map((s) => s.id) } } })
        .catch(() => undefined);
    }
    await prisma.user.deleteMany({
      where: { phoneNormalized: { in: phones } },
    });
    await prisma.phoneVerification.deleteMany({});

    await http
      .post("/api/v1/admin/staff/bootstrap")
      .send({ email: "admin-boss@lf.test", password: "BossPass123" })
      .expect(201);
    const boss = await http
      .post("/api/v1/admin/staff/login")
      .send({ email: "admin-boss@lf.test", password: "BossPass123" })
      .expect(200);
    bossToken = boss.body.data.accessToken;
    await http
      .post("/api/v1/admin/staff")
      .set("Authorization", `Bearer ${bossToken}`)
      .send({
        email: "admin-ops@lf.test",
        password: "AdminPass123",
        role: "ADMIN",
      })
      .expect(201);
    const admin = await http
      .post("/api/v1/admin/staff/login")
      .send({ email: "admin-ops@lf.test", password: "AdminPass123" })
      .expect(200);
    adminToken = admin.body.data.accessToken;
    await http
      .post("/api/v1/admin/staff")
      .set("Authorization", `Bearer ${bossToken}`)
      .send({
        email: "admin-sup@lf.test",
        password: "SupPass1234",
        role: "SUPPORT",
      })
      .expect(201);
    const sup = await http
      .post("/api/v1/admin/staff/login")
      .send({ email: "admin-sup@lf.test", password: "SupPass1234" })
      .expect(200);
    supportToken = sup.body.data.accessToken;

    const u = await makeUser("1", "Аркадий");
    userToken = u.token;
    userId = u.userId;
  }, 180000);

  afterAll(async () => {
    await app?.close();
  }, 30000);

  it("Сводка: счётчики возвращаются, пользовательский токен не проходит", async () => {
    const res = await http
      .get("/api/v1/admin/overview")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(res.body.data.users.total).toBeGreaterThan(0);
    expect(res.body.data.activity24h).toBeDefined();
    expect(res.body.data.moderation).toBeDefined();
    await http
      .get("/api/v1/admin/overview")
      .set("Authorization", `Bearer ${userToken}`)
      .expect(401);
  });

  it("Поиск пользователей: маскирование e-mail/телефона, SUPPORT имеет доступ", async () => {
    const res = await http
      .get("/api/v1/admin/users?q=Аркадий")
      .set("Authorization", `Bearer ${supportToken}`)
      .expect(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    const found = res.body.data.find((u: any) => u.userId === userId);
    expect(found).toBeTruthy();
    expect(found.email).toMatch(/\*\*\*@/);
    expect(found.email).not.toContain("adm-1");
    expect(found.phone).toMatch(/^\*\*\*\d{4}$/);
    const raw = JSON.stringify(res.body.data);
    expect(raw).not.toContain("+79999");
  });

  it("Remote config: версионирование, аудит автора, public без internal.*, права ADMIN", async () => {
    await http
      .put("/api/v1/admin/remote-config/feeds.radiusKm")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ value: 50, description: "радиус ленты по умолчанию" })
      .expect(200);
    const upd = await http
      .put("/api/v1/admin/remote-config/feeds.radiusKm")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ value: 75 })
      .expect(200);
    // Версия монотонна: повторный PUT инкрементирует её относительно предыдущего прогона.
    expect(upd.body.data.version).toBeGreaterThanOrEqual(2);

    const list = await http
      .get("/api/v1/admin/remote-config")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(
      list.body.data.find((c: any) => c.key === "feeds.radiusKm").version,
    ).toBe(upd.body.data.version);

    // SUPPORT не имеет доступа к конфигу.
    await http
      .get("/api/v1/admin/remote-config")
      .set("Authorization", `Bearer ${supportToken}`)
      .expect(403);

    await http
      .put("/api/v1/admin/remote-config/internal.secret")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ value: "hidden" })
      .expect(200);
    const pub = await http.get("/api/v1/config").expect(200);
    expect(pub.body.data["feeds.radiusKm"]).toBe(75);
    expect(pub.body.data["internal.secret"]).toBeUndefined();

    // Автор изменения зафиксирован в аудите.
    const audit = await http
      .get("/api/v1/admin/moderation/audit-log?limit=30")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const cfgLog = audit.body.data.items.find(
      (l: any) => l.action === "remote_config.updated",
    );
    expect(cfgLog).toBeTruthy();
    expect(cfgLog.actorType).toBe("STAFF");

    await http
      .delete("/api/v1/admin/remote-config/internal.secret")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const pub2 = await http.get("/api/v1/config").expect(200);
    expect(pub2.body.data["internal.secret"]).toBeUndefined();
  });

  it("Мониторинг доступен ANALYST и выше, недоступен SUPPORT", async () => {
    const res = await http
      .get("/api/v1/admin/monitoring")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(res.body.data.status).toBe("ok");
    expect(typeof res.body.data.dbLatencyMs).toBe("number");
    expect(res.body.data.memory.rssMb).toBeGreaterThan(0);
    await http
      .get("/api/v1/admin/monitoring")
      .set("Authorization", `Bearer ${supportToken}`)
      .expect(403);
  });
});
