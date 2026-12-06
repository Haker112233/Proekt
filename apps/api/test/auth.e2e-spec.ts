import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { PrismaService } from '../src/prisma/prisma.service';
import { RateLimitService } from '../src/common/rate-limit/rate-limit.service';
import { canonicalPhone, toE164 } from '../src/common/utils/domain.util';
import { sha256Hex } from '../src/common/utils/hash.util';

/**
 * E2E авторизации (Этап 3) на реальной PostgreSQL.
 * Запуск: DATABASE_URL=<test db> AUTH_DEV_MOCKS=true DEV_EXPOSE_SMS_CODE=true npm run test:e2e
 * Без DATABASE_URL тест пропускается (skip), а не зеленеет фиктивно.
 */
const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;

describeDb('Auth (e2e, PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;

  const phone = '+79990001122';
  const phone2 = '+79990003344';
  const email = 'Stage3.User@Example.com';
  const password = 'Str0ngPass!';

  beforeAll(async () => {
    process.env.AUTH_DEV_MOCKS = 'true';
    process.env.DEV_EXPOSE_SMS_CODE = 'true';
    // Тест использует in-memory limiter (без Redis), чтобы лимиты были изолированы.
    delete process.env.REDIS_URL;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalInterceptors(new ResponseInterceptor());
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    // Чистим только собственные тестовые данные (не трогаем другие наборы тестов).
    const testPhones = [phone, phone2, '+79995550011', '+79995550022'];
    await prisma.user.deleteMany({ where: { phoneNormalized: { in: testPhones } } });
    await prisma.authIdentity.deleteMany({ where: { providerUserId: { in: ['subject-777', 'subject-x'] } } });
    await prisma.phoneVerification.deleteMany({});
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  /** Сброс SMS-лимитов перед сценарием: 60-секундный кулдаун — реальное правило, тесты его не отключают. */
  const resetSmsLimits = async (phoneNumber: string): Promise<void> => {
    const rl = app.get(RateLimitService);
    const phoneHash = sha256Hex(canonicalPhone(toE164(phoneNumber)!));
    await rl.reset(`sms:cooldown:${phoneHash}`);
    await rl.reset(`sms:send:${phoneHash}:15m`);
    await rl.reset(`sms:verify:${phoneHash}`);
  };

  const requestCode = async (phoneNumber: string, purpose: string): Promise<string> => {
    await resetSmsLimits(phoneNumber);
    const res = await http.post('/api/v1/auth/phone/request-code').send({ phone: phoneNumber, purpose });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.devCode).toMatch(/^\d{6}$/);
    return res.body.data.devCode;
  };

  it('полный цикл регистрации по e-mail: код → 18+ → документы → сессия → me → refresh', async () => {
    const code = await requestCode(phone, 'REGISTRATION');

    const reg = await http
      .post('/api/v1/auth/register/email')
      .send({ email, password, phone, phoneCode: code, birthDate: '1997-05-20' })
      .expect(201);
    expect(reg.body.data.nextStep).toBe('PROFILE');
    expect(reg.body.data.tokens.accessToken).toBeTruthy();
    expect(reg.body.data.tokens.refreshToken).toBeTruthy();
    expect(JSON.stringify(reg.body)).not.toContain(password);

    const me = await http.get('/api/v1/auth/me').set('Authorization', `Bearer ${reg.body.data.tokens.accessToken}`).expect(200);
    expect(me.body.data.phoneVerified).toBe(true);
    expect(me.body.data.birthDate).toBe('1997-05-20');
    // E-mail в ответе нормализован.
    expect(me.body.data.email).toBe('stage3.user@example.com');

    const refreshed = await http
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: reg.body.data.tokens.refreshToken })
      .expect(201);
    expect(refreshed.body.data.tokens.refreshToken).not.toBe(reg.body.data.tokens.refreshToken);
    // Старый refresh уже недействителен.
    await http.post('/api/v1/auth/refresh').send({ refreshToken: reg.body.data.tokens.refreshToken }).expect(401);
  }, 30000);

  it('повторное использование ротированного refresh отзывает все сессии (reuse detection)', async () => {
    const login = await http.post('/api/v1/auth/login/email').send({ email, password }).expect(201);
    const first = login.body.data.tokens.refreshToken;

    const rotated = await http.post('/api/v1/auth/refresh').send({ refreshToken: first }).expect(201);
    const fresh = rotated.body.data.tokens.refreshToken;

    // Используем старый токен ещё раз → 401 + отзыв всех сессий пользователя.
    await http.post('/api/v1/auth/refresh').send({ refreshToken: first }).expect(401);
    await http.post('/api/v1/auth/refresh').send({ refreshToken: fresh }).expect(401);
  }, 30000);

  it('неверный пароль и несуществующий e-mail дают одинаковый 401', async () => {
    const a = await http.post('/api/v1/auth/login/email').send({ email, password: 'WrongPass1' }).expect(401);
    const b = await http.post('/api/v1/auth/login/email').send({ email: 'nobody@example.com', password }).expect(401);
    expect(a.body.error.code).toBe(b.body.error.code);
  });

  it('18- проверка: регистрация младше 18 запрещена', async () => {
    const code = await requestCode(phone2, 'REGISTRATION');
    const youngDate = new Date();
    youngDate.setUTCFullYear(youngDate.getUTCFullYear() - 17);
    const res = await http
      .post('/api/v1/auth/register/email')
      .send({ email: 'teen@example.com', password, phone: phone2, phoneCode: code, birthDate: youngDate.toISOString().slice(0, 10) })
      .expect(400);
    expect(res.body.error.code).toBe('UNDERAGE');
  });

  it('повторная регистрация того же телефона → ALREADY_REGISTERED', async () => {
    const code = await requestCode(phone, 'REGISTRATION');
    const res = await http
      .post('/api/v1/auth/register/email')
      .send({ email: 'other@example.com', password, phone, phoneCode: code, birthDate: '1990-01-01' })
      .expect(409);
    expect(JSON.stringify(res.body)).toContain('ALREADY_REGISTERED');
  });

  it('вход по телефону и SMS-коду создаёт новую сессию', async () => {
    const code = await requestCode(phone, 'LOGIN');
    const res = await http.post('/api/v1/auth/login/phone').send({ phone, code }).expect(201);
    expect(res.body.data.tokens.accessToken).toBeTruthy();
  }, 30000);

  it('соц. вход без телефона: идентичность сохраняется, токены не выдаются', async () => {
    const res = await http
      .post('/api/v1/auth/social')
      .send({ provider: 'APPLE', idToken: 'dev:apple:subject-777:user@icloud.com' })
      .expect(201);
    expect(res.body.data.pendingIdentity).toBe(true);
    expect(res.body.data.nextStep).toBe('PHONE_REQUIRED');
    expect(res.body.data.tokens).toBeUndefined();
    const identity = await prisma.authIdentity.findUnique({
      where: { provider_providerUserId: { provider: 'APPLE', providerUserId: 'subject-777' } },
    });
    expect(identity?.status).toBe('PENDING_PHONE_LINK');
    expect(identity?.userId).toBeNull();
  });

  it('соц. вход с телефоном существующего аккаунта привязывает идентичность (Q9)', async () => {
    const code = await requestCode(phone, 'PHONE_LINKING');
    const res = await http
      .post('/api/v1/auth/social')
      .send({ provider: 'APPLE', idToken: 'dev:apple:subject-777:user@icloud.com', phone, phoneCode: code })
      .expect(201);
    expect(res.body.data.tokens.accessToken).toBeTruthy();
    const identity = await prisma.authIdentity.findUnique({
      where: { provider_providerUserId: { provider: 'APPLE', providerUserId: 'subject-777' } },
    });
    expect(identity?.status).toBe('LINKED');
    expect(identity?.userId).toBe(res.body.data.user.id);
  }, 30000);

  it('без ключей провайдера и без моков соц. вход честно возвращает PROVIDER_NOT_CONFIGURED', async () => {
    // Отдельное приложение с выключенными моками: провайдер выбирается на старте модуля.
    const savedMocks = process.env.AUTH_DEV_MOCKS;
    process.env.AUTH_DEV_MOCKS = 'false';
    const noMocksRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const noMocksApp = noMocksRef.createNestApplication();
    noMocksApp.setGlobalPrefix('api/v1');
    // Те же глобальные фильтр/интерсептор, что в main.ts — иначе формат ошибок не проверяем.
    noMocksApp.useGlobalFilters(new HttpExceptionFilter());
    noMocksApp.useGlobalInterceptors(new ResponseInterceptor());
    await noMocksApp.init();
    try {
      const res = await request(noMocksApp.getHttpServer())
        .post('/api/v1/auth/social')
        .send({ provider: 'GOOGLE', idToken: 'dev:google:subject-x' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PROVIDER_NOT_CONFIGURED');
    } finally {
      await noMocksApp.close();
      process.env.AUTH_DEV_MOCKS = savedMocks ?? 'true';
    }
  }, 30000);

  it('защита SMS: кулдаун 60 с между повторными отправками на один номер', async () => {
    const target = '+79995550011';
    const first = await http.post('/api/v1/auth/phone/request-code').send({ phone: target, purpose: 'LOGIN' }).expect(201);
    expect(first.body.data.devCode).toMatch(/^\d{6}$/);
    const second = await http.post('/api/v1/auth/phone/request-code').send({ phone: target, purpose: 'LOGIN' });
    expect([409, 429]).toContain(second.status);
  });

  it('проверка кода: неверный код не создаёт сессию и увеличивает attempts', async () => {
    const target = '+79995550022';
    const code = await requestCode(target, 'LOGIN');
    const wrong = code === '000000' ? '111111' : '000000';
    const res = await http.post('/api/v1/auth/login/phone').send({ phone: target, code: wrong }).expect(400);
    expect(res.body.error.code).toBe('CODE_INVALID');
    const record = await prisma.phoneVerification.findFirst({ where: { phoneHash: { not: '' } }, orderBy: { createdAt: 'desc' } });
    expect(record?.attempts).toBe(1);
  }, 20000);

  it('health открыт без токена, защищённые маршруты без токена → 401', async () => {
    await http.get('/api/v1/health').expect(200);
    await http.get('/api/v1/auth/me').expect(401);
  });
});
