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
  Buffer.alloc(64, 7),
]);

describeDb("Verification (e2e, PostgreSQL)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const phone = "+79996000001";
  const phone2 = "+79996000002";
  const email = "verify-me@test.local";
  const email2 = "verify-two@test.local";
  const staffEmail = "verif-mod@lf.test";
  const staffPassword = "ModerPass123";

  beforeAll(async () => {
    process.env.DEV_EXPOSE_SMS_CODE = "true";
    process.env.STAFF_MFA_DEV = "false";
    process.env.MEDIA_LOCAL_DIR = "/tmp/loveface-media-verify-e2e";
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
          { phoneNormalized: { in: [phone, phone2] } },
          { email: { in: [email, email2] } },
        ],
      },
    });
    await prisma.staffUser.deleteMany({ where: { email: staffEmail } });
  }, 120000);

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: {
        OR: [
          { phoneNormalized: { in: [phone, phone2] } },
          { email: { in: [email, email2] } },
        ],
      },
    });
    await prisma.verificationRequest
      .deleteMany({ where: { profile: { user: { email } } } })
      .catch(() => undefined);
    await prisma.staffUser.deleteMany({ where: { email: staffEmail } });
    await app?.close();
  }, 30000);

  it("селфи → очередь модерации → одобрение ставит значок, селфи удаляется", async () => {
    // Пользователь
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
        birthDate: "1993-09-09",
      })
      .expect(201);
    const token = reg.body.data.tokens.accessToken as string;
    await http
      .patch("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ displayName: "Проверяемый", gender: "MALE", cityName: "Москва" })
      .expect(200);

    const initial = await http
      .get("/api/v1/verification/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(initial.body.data.isVerified).toBe(false);
    expect(initial.body.data.selfiePolicy.biometricMatching).toBe(false);

    const submitted = await http
      .post("/api/v1/verification/requests")
      .set("Authorization", `Bearer ${token}`)
      .attach("file", JPEG, {
        filename: "selfie.jpg",
        contentType: "image/jpeg",
      })
      .expect(201);
    const requestId = submitted.body.data.requestId as string;
    expect(submitted.body.data.status).toBe("PENDING");

    // Повторная заявка — 409.
    await http
      .post("/api/v1/verification/requests")
      .set("Authorization", `Bearer ${token}`)
      .attach("file", JPEG, {
        filename: "selfie.jpg",
        contentType: "image/jpeg",
      })
      .expect(409);

    // Селфи в БД есть (ключ), пользователю не отдаётся.
    const stored = await prisma.verificationRequest.findUniqueOrThrow({
      where: { id: requestId },
    });
    expect(stored.selfieStorageKey).toBeTruthy();

    // Сотрудник: создаём напрямую в тестовой БД (bootstrap доступен только когда сотрудников нет).
    const bcrypt = await import("bcryptjs");
    const passwordHash = await bcrypt.hash(staffPassword, 12);
    await prisma.staffUser.create({
      data: { email: staffEmail, passwordHash, role: "MODERATOR" },
    });
    const login = await http
      .post("/api/v1/admin/staff/login")
      .send({ email: staffEmail, password: staffPassword })
      .expect(200);
    const staffToken = login.body.data.accessToken as string;

    const queue = await http
      .get("/api/v1/admin/verifications")
      .set("Authorization", `Bearer ${staffToken}`)
      .expect(200);
    expect(
      (queue.body.data as Array<{ id: string }>).some(
        (r) => r.id === requestId,
      ),
    ).toBe(true);

    // Пользователь не видит очередь.
    await http
      .get("/api/v1/admin/verifications")
      .set("Authorization", `Bearer ${token}`)
      .expect(401);

    // Одобрение.
    const decided = await http
      .post(`/api/v1/admin/verifications/${requestId}/decide`)
      .set("Authorization", `Bearer ${staffToken}`)
      .send({ approve: true, note: "фото и селфи совпадают визуально" })
      .expect(200);
    expect(decided.body.data.isVerified).toBe(true);

    const after = await http
      .get("/api/v1/verification/me")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(after.body.data.isVerified).toBe(true);
    expect(after.body.data.request.status).toBe("APPROVED");
    const purged = await prisma.verificationRequest.findUniqueOrThrow({
      where: { id: requestId },
    });
    expect(purged.selfieStorageKey).toBeNull();
  }, 180000);

  it("отзыв заявки до решения и отклонение с причиной", async () => {
    // Второй пользователь.
    const first2 = await http
      .post("/api/v1/auth/phone/request-code")
      .send({ phone: phone2, purpose: "REGISTRATION" })
      .expect(201);
    const reg2 = await http
      .post("/api/v1/auth/register/email")
      .send({
        email: email2,
        password: "Passw0rd!",
        phone: phone2,
        phoneCode: first2.body.data.devCode,
        birthDate: "1994-04-04",
      })
      .expect(201);
    const token2 = reg2.body.data.tokens.accessToken as string;
    await http
      .patch("/api/v1/profiles/me")
      .set("Authorization", `Bearer ${token2}`)
      .send({ displayName: "Второй", gender: "FEMALE", cityName: "Москва" })
      .expect(200);

    await http
      .post("/api/v1/verification/requests")
      .set("Authorization", `Bearer ${token2}`)
      .attach("file", JPEG, { filename: "s.jpg", contentType: "image/jpeg" })
      .expect(201);
    await http
      .delete("/api/v1/verification/requests")
      .set("Authorization", `Bearer ${token2}`)
      .expect(200);
    const status = await http
      .get("/api/v1/verification/me")
      .set("Authorization", `Bearer ${token2}`)
      .expect(200);
    expect(status.body.data.isVerified).toBe(false);

    // Третья заявка после отзыва и отклонение сотрудником.
    const again = await http
      .post("/api/v1/verification/requests")
      .set("Authorization", `Bearer ${token2}`)
      .attach("file", JPEG, { filename: "s.jpg", contentType: "image/jpeg" })
      .expect(201);
    const login = await http
      .post("/api/v1/admin/staff/login")
      .send({ email: staffEmail, password: staffPassword })
      .expect(200);
    await http
      .post(`/api/v1/admin/verifications/${again.body.data.requestId}/decide`)
      .set("Authorization", `Bearer ${login.body.data.accessToken}`)
      .send({ approve: false, note: "фото не соответствует селфи" })
      .expect(200);
    const rejected = await http
      .get("/api/v1/verification/me")
      .set("Authorization", `Bearer ${token2}`)
      .expect(200);
    expect(rejected.body.data.isVerified).toBe(false);
    expect(rejected.body.data.request.status).toBe("REJECTED");
    expect(rejected.body.data.request.reviewerNote).toContain(
      "не соответствует",
    );
  }, 180000);
});
