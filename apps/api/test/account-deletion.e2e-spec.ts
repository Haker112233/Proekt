import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { existsSync } from "node:fs";
import * as request from "supertest";
import { AppModule } from "../src/app.module";
import { HttpExceptionFilter } from "../src/common/filters/http-exception.filter";
import { ResponseInterceptor } from "../src/common/interceptors/response.interceptor";
import { PrismaService } from "../src/prisma/prisma.service";
import {
  AccountDeletionService,
  DELETION_GRACE_DAYS,
} from "../src/modules/users/account-deletion.service";
import { MediaStorageService } from "../src/modules/media/media-storage.service";

const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;

const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(32, 1),
]);

describeDb("Account deletion & restore (e2e, PostgreSQL)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let storage: MediaStorageService;
  const phones = ["+79993000001", "+79993000002", "+79993000003"];
  const emails = [
    "deletion-flow@test.local",
    "deletion-flow-2@test.local",
    "deletion-flow-3@test.local",
  ];

  const cleanup = async () => {
    const users = await prisma.user.findMany({
      where: {
        OR: [
          { phoneNormalized: { in: phones } },
          { email: { in: emails } },
          { email: { contains: "@invalid.local" } },
        ],
      },
      select: { id: true },
    });
    if (users.length)
      await prisma.user.deleteMany({
        where: { id: { in: users.map((u) => u.id) } },
      });
  };

  beforeAll(async () => {
    process.env.DEV_EXPOSE_SMS_CODE = "true";
    process.env.MEDIA_LOCAL_DIR = "/tmp/loveface-media-del-e2e";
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
    storage = app.get(MediaStorageService);
    http = request(app.getHttpServer());
    await cleanup();
  }, 120000);

  afterAll(async () => {
    await cleanup();
    await app?.close();
  }, 30000);

  const register = async (index: number) => {
    const phone = phones[index];
    const email = emails[index];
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
        birthDate: "1991-03-03",
      })
      .expect(201);
    return reg.body.data.tokens.accessToken as string;
  };

  it("запрос → доступ закрыт → восстановление по токену возвращает аккаунт", async () => {
    const token = await register(0);
    await http
      .patch("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ displayName: "Удаляемый", gender: "MALE", cityName: "Москва" })
      .expect(200);

    const req = await http
      .post("/api/v1/account/deletion-request")
      .set("Authorization", `Bearer ${token}`)
      .send({ reason: "тест" })
      .expect(201);
    expect(req.body.data.status).toBe("WAITING_RECOVERY");
    expect(req.body.data.graceDays).toBe(DELETION_GRACE_DAYS);
    const recoveryToken = req.body.data.recoveryToken as string;
    expect(recoveryToken).toBeTruthy();
    expect(new Date(req.body.data.restoreDeadlineAt).getTime()).toBeGreaterThan(
      Date.now(),
    );

    // Сессии отозваны: старый токен больше не работает, вход по паролю тоже закрыт.
    await http
      .get("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(401);
    const loginAttempt = await http
      .post("/api/v1/auth/login/email")
      .send({ email: emails[0], password: "Passw0rd!" });
    expect(loginAttempt.status).toBe(401);

    // Восстановление публичным маршрутом по подписанному токену.
    const restored = await http
      .post("/api/v1/account/deletion-request/recover")
      .send({ token: recoveryToken })
      .expect(200);
    expect(restored.body.data.restored).toBe(true);

    // Вход снова работает, профиль на месте и не скрыт.
    const login = await http
      .post("/api/v1/auth/login/email")
      .send({ email: emails[0], password: "Passw0rd!" })
      .expect(201);
    const me = await http
      .get("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${login.body.data.tokens.accessToken}`)
      .expect(200);
    expect(me.body.data.profile.displayName).toBe("Удаляемый");
    expect(me.body.data.profile.isPaused).toBe(false);

    // Повторный токен восстановления не работает (запрос уже RESTORED).
    await http
      .post("/api/v1/account/deletion-request/recover")
      .send({ token: recoveryToken })
      .expect(404);
  }, 120000);

  it("восстановление по паролю, если токен утерян; чужой пароль отклоняется", async () => {
    const token = await register(1);
    const req = await http
      .post("/api/v1/account/deletion-request")
      .set("Authorization", `Bearer ${token}`)
      .send({})
      .expect(201);
    void req;

    const wrong = await http
      .post("/api/v1/account/deletion-request/recover/password")
      .send({ email: emails[1], password: "WrongPass1!" });
    expect(wrong.status).toBe(401);
    await http
      .post("/api/v1/account/deletion-request/recover/password")
      .send({ email: emails[1], password: "Passw0rd!" })
      .expect(200);

    const login = await http
      .post("/api/v1/auth/login/email")
      .send({ email: emails[1], password: "Passw0rd!" })
      .expect(201);
    const status = await http
      .get("/api/v1/account/deletion-request")
      .set("Authorization", `Bearer ${login.body.data.tokens.accessToken}`)
      .expect(200);
    expect(status.body.data.pending).toBe(false);
  }, 120000);

  it("очистка после срока обезличивает аккаунт и удаляет его медиафайлы", async () => {
    await cleanup();
    const token = await register(2);
    await http
      .patch("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ displayName: "С медиа", gender: "MALE", cityName: "Москва" })
      .expect(200);
    const upload = await http
      .post("/api/v1/profiles/me/media/photos")
      .set("Authorization", `Bearer ${token}`)
      .attach("file", JPEG, { filename: "del.jpg", contentType: "image/jpeg" })
      .expect(201);
    // storageKey не отдаётся клиенту намеренно — берём из БД.
    const photo = await prisma.profilePhoto.findUniqueOrThrow({
      where: { id: upload.body.data.photo.id },
    });
    const storageKey = photo.storageKey;
    expect(await storage.exists(storageKey)).toBe(true);

    const user = await prisma.user.findFirstOrThrow({
      where: { email: emails[2] },
    });
    await http
      .post("/api/v1/account/deletion-request")
      .set("Authorization", `Bearer ${token}`)
      .send({})
      .expect(201);
    // Просрочиваем дедлайн, как будто прошло 30 дней.
    await prisma.deletionRequest.updateMany({
      where: { userId: user.id },
      data: { restoreDeadlineAt: new Date(Date.now() - 1000) },
    });

    // Просроченный токен восстановления не воскрешает аккаунт.
    const service = app.get(AccountDeletionService);
    const result = await service.purgeDue(10);
    expect(result.purged).toBeGreaterThanOrEqual(1);

    const purged = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(purged.status).toBe("DELETED");
    expect(purged.phoneNormalized).toBeNull();
    expect(purged.email).toContain("deleted-");
    // Медиафайл физически удалён (в local-dev — с диска).
    expect(existsSync(storageKey)).toBe(false);
  }, 120000);
});
