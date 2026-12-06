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

describeDb("Favorites & profile history (e2e, PostgreSQL)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const users: Record<
    string,
    { token: string; profileId: string; userId: string }
  > = {};

  const makeUser = async (
    tag: string,
    name: string,
    gender: "MALE" | "FEMALE",
    city = "Москва",
  ) => {
    const phone = `+79994${tag.padStart(6, "0")}`.slice(0, 14);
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
        email: `fav-${tag}@test.local`,
        password: "Passw0rd!",
        phone,
        phoneCode: code,
        birthDate: "1993-03-03",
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
        cityName: city,
        bio: "Профиль для тестов избранного и истории",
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
    delete process.env.REDIS_URL;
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

    const phones = ["+79994000001", "+79994000002", "+79994000003"];
    await prisma.user.deleteMany({
      where: { phoneNormalized: { in: phones } },
    });
    await prisma.phoneVerification.deleteMany({});

    // Изоляция: этот файл делит БД с другими, где уведомления уже создаются.
    // Считаем уведомления только по своим пользователям.
    const stale = await prisma.user.findMany({
      where: { phoneNormalized: { in: phones } },
      select: { id: true },
    });
    if (stale.length)
      await prisma.notification.deleteMany({
        where: { userId: { in: stale.map((u) => u.id) } },
      });

    users.me = await makeUser("1", "Ольга", "FEMALE");
    users.b = await makeUser("2", "Богдан", "MALE", "Казань");
    users.c = await makeUser("3", "Виктория", "FEMALE");
  }, 120000);

  afterAll(async () => {
    if (app) await app.close();
  });

  it("добавление в избранное не создаёт уведомление владельцу и не ставит лайк", async () => {
    const res = await http
      .post("/api/v1/favorites")
      .set("Authorization", `Bearer ${users.me.token}`)
      .send({ targetProfileId: users.b.profileId })
      .expect(201);
    expect(res.body.data.alreadyExists).toBe(false);

    // Уведомлений о добавлении в избранное быть не должно: у владельца избранного
    // и у цели не появляется ни одного уведомления.
    const notifications = await prisma.notification.count({
      where: {
        userId: { in: [users.me.userId, users.b.userId, users.c.userId] },
      },
    });
    expect(notifications).toBe(0);
    const likes = await prisma.like.count({
      where: {
        fromProfileId: users.me.profileId,
        toProfileId: users.b.profileId,
      },
    });
    expect(likes).toBe(0);
  });

  it("повторное добавление идемпотентно", async () => {
    const res = await http
      .post("/api/v1/favorites")
      .set("Authorization", `Bearer ${users.me.token}`)
      .send({ targetProfileId: users.b.profileId })
      .expect(201);
    expect(res.body.data.alreadyExists).toBe(true);
    const count = await prisma.favorite.count({
      where: { profileId: users.me.profileId },
    });
    expect(count).toBe(1);
  });

  it("поиск по имени и городу, сортировка по имени", async () => {
    await http
      .post("/api/v1/favorites")
      .set("Authorization", `Bearer ${users.me.token}`)
      .send({ targetProfileId: users.c.profileId })
      .expect(201);

    const byName = await http
      .get("/api/v1/favorites?query=Богдан")
      .set("Authorization", `Bearer ${users.me.token}`)
      .expect(200);
    expect(
      (byName.body.data.items as Array<{ profileId: string }>).map(
        (i) => i.profileId,
      ),
    ).toEqual([users.b.profileId]);

    const byCity = await http
      .get("/api/v1/favorites?query=Казань")
      .set("Authorization", `Bearer ${users.me.token}`)
      .expect(200);
    expect(
      (byCity.body.data.items as Array<{ profileId: string }>).length,
    ).toBe(1);

    const sorted = await http
      .get("/api/v1/favorites?sort=name")
      .set("Authorization", `Bearer ${users.me.token}`)
      .expect(200);
    const names = (
      sorted.body.data.items as Array<{ displayName: string }>
    ).map((i) => i.displayName);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "ru")));
    expect(sorted.body.data.total).toBe(2);
  });

  it("нельзя добавить себя; удаление из избранного работает", async () => {
    await http
      .post("/api/v1/favorites")
      .set("Authorization", `Bearer ${users.me.token}`)
      .send({ targetProfileId: users.me.profileId })
      .expect(400);
    await http
      .delete(`/api/v1/favorites/${users.c.profileId}`)
      .set("Authorization", `Bearer ${users.me.token}`)
      .expect(204);
    const list = await http
      .get("/api/v1/favorites")
      .set("Authorization", `Bearer ${users.me.token}`)
      .expect(200);
    expect(
      (list.body.data.items as Array<{ profileId: string }>).some(
        (i) => i.profileId === users.c.profileId,
      ),
    ).toBe(false);
  });

  it("история «кто смотрел меня»: уникальные зрители с числом просмотров", async () => {
    // Богдан смотрит Ольгу дважды через явный эндпоинт просмотров.
    await http
      .post("/api/v1/discovery/views")
      .set("Authorization", `Bearer ${users.b.token}`)
      .send({ profileId: users.me.profileId, source: "PROFILE_OPEN" })
      .expect(201);
    await http
      .post("/api/v1/discovery/views")
      .set("Authorization", `Bearer ${users.b.token}`)
      .send({ profileId: users.me.profileId, source: "SEARCH" })
      .expect(201);
    await http
      .post("/api/v1/discovery/views")
      .set("Authorization", `Bearer ${users.c.token}`)
      .send({ profileId: users.me.profileId, source: "PROFILE_OPEN" })
      .expect(201);

    const res = await http
      .get("/api/v1/profile-history/viewed-me")
      .set("Authorization", `Bearer ${users.me.token}`)
      .expect(200);
    const items = res.body.data.items as Array<{
      profileId: string;
      times: number;
    }>;
    const b = items.find((i) => i.profileId === users.b.profileId);
    expect(b).toBeTruthy();
    expect(b!.times).toBe(2);
    expect(items.find((i) => i.profileId === users.c.profileId)).toBeTruthy();
    expect(res.body.data.total).toBe(2);
  });

  it("история «кого смотрел я» и очистка истории", async () => {
    const res = await http
      .get("/api/v1/profile-history/viewed-by-me")
      .set("Authorization", `Bearer ${users.b.token}`)
      .expect(200);
    expect(
      (res.body.data.items as Array<{ profileId: string }>).some(
        (i) => i.profileId === users.me.profileId,
      ),
    ).toBe(true);

    const clear = await http
      .delete("/api/v1/profile-history/viewed-by-me")
      .set("Authorization", `Bearer ${users.b.token}`)
      .expect(200);
    expect(clear.body.data.cleared).toBeGreaterThan(0);
    const after = await http
      .get("/api/v1/profile-history/viewed-by-me")
      .set("Authorization", `Bearer ${users.b.token}`)
      .expect(200);
    expect((after.body.data.items as Array<unknown>).length).toBe(0);
  });

  it("в истории нет точных координат", async () => {
    const res = await http
      .get("/api/v1/profile-history/viewed-me")
      .set("Authorization", `Bearer ${users.me.token}`)
      .expect(200);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain("latitude");
    expect(body).not.toContain("longitude");
  });
});
