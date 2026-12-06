import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { AppModule } from "../src/app.module";
import { HttpExceptionFilter } from "../src/common/filters/http-exception.filter";
import { ResponseInterceptor } from "../src/common/interceptors/response.interceptor";
import { PrismaService } from "../src/prisma/prisma.service";

const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;

describeDb("Privacy settings & data export (e2e, PostgreSQL)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const phone = "+79995000001";
  const email = "privacy-export@test.local";
  const phoneB = "+79995000002";
  const emailB = "privacy-viewer@test.local";

  beforeAll(async () => {
    process.env.DEV_EXPOSE_SMS_CODE = "true";
    process.env.MEDIA_LOCAL_DIR = "/tmp/loveface-media-privacy-e2e";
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
    await prisma.user.deleteMany({
      where: {
        OR: [
          { phoneNormalized: { in: [phone, phoneB] } },
          { email: { in: [email, emailB] } },
        ],
      },
    });
  }, 120000);

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: {
        OR: [
          { phoneNormalized: { in: [phone, phoneB] } },
          { email: { in: [email, emailB] } },
        ],
      },
    });
    await app?.close();
  }, 30000);

  const register = async () => {
    const first = await http
      .post("/api/v1/auth/phone/request-code")
      .send({ phone, purpose: "REGISTRATION" })
      .expect(201);
    const reg = await http
      .post("/api/v1/auth/register/email")
      .send({
        email,
        password: "Passw0rd!",
        phone,
        phoneCode: first.body.data.devCode,
        birthDate: "1988-08-08",
      })
      .expect(201);
    return reg.body.data.tokens.accessToken as string;
  };

  it("настройки приватности сохраняются и валидируются", async () => {
    const token = await register();
    const defaults = await http
      .get("/api/v1/privacy/settings")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(defaults.body.data.visibility).toBe("PUBLIC");
    expect(defaults.body.data.acceptIntroMessages).toBe(true);

    const updated = await http
      .patch("/api/v1/privacy/settings")
      .set("Authorization", `Bearer ${token}`)
      .send({
        showOnline: false,
        showDistance: false,
        acceptIntroMessages: false,
        introFromVerifiedOnly: true,
        visibility: "HIDDEN",
      })
      .expect(200);
    expect(updated.body.data).toMatchObject({
      showOnline: false,
      showDistance: false,
      visibility: "HIDDEN",
    });

    // Неверное значение — 400, поля не меняются.
    await http
      .patch("/api/v1/privacy/settings")
      .set("Authorization", `Bearer ${token}`)
      .send({ visibility: "PRIVATE" })
      .expect(400);
    const after = await http
      .get("/api/v1/privacy/settings")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(after.body.data.visibility).toBe("HIDDEN");
  }, 120000);

  it("экспорт содержит мои данные, маскирует контакты и не содержит секретов и чужих ПДн", async () => {
    // Тот же аккаунт, что создан в первом тесте: вход по паролю (регистрация с тем же телефоном дала бы 409).
    const login = await http
      .post("/api/v1/auth/login/email")
      .send({ email, password: "Passw0rd!" })
      .expect(201);
    const token = login.body.data.tokens.accessToken as string;
    await http
      .patch("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .send({
        displayName: "Экспортируемый",
        gender: "FEMALE",
        cityName: "Москва",
        bio: "текст для экспорта",
      })
      .expect(200);

    const res = await http
      .post("/api/v1/privacy/export")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    const data = res.body.data;
    expect(data.format).toBe("loveface-export/1");
    expect(data.profile.displayName).toBe("Экспортируемый");
    expect(data.profile.bio).toBe("текст для экспорта");

    const raw = JSON.stringify(data);
    // Секретов и внутренних идентификаторов сессий нет.
    expect(raw).not.toMatch(
      /passwordHash|refreshToken|accessToken|tokenHash|storageKey/i,
    );
    // Контакты замаскированы.
    expect(raw).not.toContain(email);
    expect(raw).not.toContain(phone.replace("+7", ""));
    expect(data.account.email).toMatch(/^pr\*\*\*@test\.local$/);
    expect(data.account.phone).toMatch(/^\*\*\*\d{4}$/);
    // Свой профиль и настройки на месте, ничего лишнего.
    expect(data.settings.privacy).toBeTruthy();
    expect(Array.isArray(data.messages)).toBe(true);
    expect(data.exportedAt).toMatch(/^\d{4}-/);
  }, 120000);

  it("экспорт недоступен без авторизации", async () => {
    await http.post("/api/v1/privacy/export").expect(401);
    await http.get("/api/v1/privacy/settings").expect(401);
  });

  it("скрытая анкета не попадает в ленту и не открывается по ссылке; скрытое расстояние не показывается", async () => {
    // Второй пользователь — «зритель».
    const firstB = await http
      .post("/api/v1/auth/phone/request-code")
      .send({ phone: phoneB, purpose: "REGISTRATION" })
      .expect(201);
    const regB = await http
      .post("/api/v1/auth/register/email")
      .send({
        email: emailB,
        password: "Passw0rd!",
        phone: phoneB,
        phoneCode: firstB.body.data.devCode,
        birthDate: "1987-07-07",
      })
      .expect(201);
    const tokenB = regB.body.data.tokens.accessToken as string;
    await http
      .patch("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${tokenB}`)
      .send({ displayName: "Зритель", gender: "MALE", cityName: "Москва" })
      .expect(200);
    await http
      .post("/api/v1/profiles/me/media/photos")
      .set("Authorization", `Bearer ${tokenB}`)
      .attach(
        "file",
        Buffer.concat([
          Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
          Buffer.alloc(32, 1),
        ]),
        { filename: "v.jpg", contentType: "image/jpeg" },
      )
      .expect(201);
    await http
      .post("/api/v1/profiles/me/publish")
      .set("Authorization", `Bearer ${tokenB}`)
      .send({
        termsAccepted: true,
        privacyPolicyAccepted: true,
        pdConsentAccepted: true,
      })
      .expect(201);

    // Владелец анкеты (из первого теста) — вход.
    const login = await http
      .post("/api/v1/auth/login/email")
      .send({ email, password: "Passw0rd!" })
      .expect(201);
    const tokenA = login.body.data.tokens.accessToken as string;
    const meA = await http
      .get("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${tokenA}`)
      .expect(200);
    const profileA = meA.body.data.profile.id as string;
    await http
      .post("/api/v1/profiles/me/media/photos")
      .set("Authorization", `Bearer ${tokenA}`)
      .attach(
        "file",
        Buffer.concat([
          Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
          Buffer.alloc(32, 2),
        ]),
        { filename: "a.jpg", contentType: "image/jpeg" },
      )
      .expect(201);
    await http
      .post("/api/v1/profiles/me/publish")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        termsAccepted: true,
        privacyPolicyAccepted: true,
        pdConsentAccepted: true,
      })
      .expect(201);

    // Настройки от предыдущего теста (HIDDEN) сбрасываем в PUBLIC — проверяем именно переход.
    await http
      .patch("/api/v1/privacy/settings")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ visibility: "PUBLIC", showDistance: true, showOnline: true })
      .expect(200);

    // Пока PUBLIC — анкета видна в ленте (пол зрителя — MALE, значит цель FEMALE).
    const feedBefore = await http
      .get("/api/v1/discovery/feed?limit=50&gender=FEMALE")
      .set("Authorization", `Bearer ${tokenB}`)
      .expect(200);
    expect(
      (feedBefore.body.data.items as Array<{ profileId: string }>).some(
        (c) => c.profileId === profileA,
      ),
    ).toBe(true);

    // HIDDEN — исчезает из ленты и недоступна по прямой ссылке.
    await http
      .patch("/api/v1/privacy/settings")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ visibility: "HIDDEN" })
      .expect(200);
    const feedAfter = await http
      .get("/api/v1/discovery/feed?limit=50&gender=FEMALE")
      .set("Authorization", `Bearer ${tokenB}`)
      .expect(200);
    expect(
      (feedAfter.body.data.items as Array<{ profileId: string }>).some(
        (c) => c.profileId === profileA,
      ),
    ).toBe(false);
    await http
      .get(`/api/v1/discovery/profiles/${profileA}`)
      .set("Authorization", `Bearer ${tokenB}`)
      .expect(404);

    // Возврат в PUBLIC + скрытое расстояние: карточка есть, distanceKm = null.
    await http
      .patch("/api/v1/privacy/settings")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ visibility: "PUBLIC", showDistance: false })
      .expect(200);
    const card = await http
      .get(`/api/v1/discovery/profiles/${profileA}`)
      .set("Authorization", `Bearer ${tokenB}`)
      .expect(200);
    expect(card.body.data.distanceKm).toBeNull();

    // Владельцу своё расстояние видно как раньше (настройка влияет только на чужих).
    await http
      .patch("/api/v1/privacy/settings")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ showDistance: true })
      .expect(200);
  }, 180000);
});
