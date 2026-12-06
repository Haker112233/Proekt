import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { PrismaService } from '../src/prisma/prisma.service';
import { AccountDeletionService } from '../src/modules/users/account-deletion.service';

const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;

describeDb('Account deletion & restore (e2e, PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const phone = '+79993000001';
  const phone2 = '+79993000002';
  const email = 'deletion-flow@test.local';
  const email2 = 'deletion-flow-2@test.local';
  const cleanup = async () => {
    const users = await prisma.user.findMany({
      where: { OR: [{ phoneNormalized: phone }, { phoneNormalized: phone2 }, { email }, { email: email2 }, { email: { contains: '@invalid.local' } }] },
      select: { id: true },
    });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  };

  beforeAll(async () => {
    process.env.DEV_EXPOSE_SMS_CODE = 'true';
    process.env.MEDIA_LOCAL_DIR = '/tmp/loveface-media-del-e2e';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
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

  const register = async (index = 1) => {
    const p = index === 1 ? phone : phone2;
    const e = index === 1 ? email : email2;
    const first = await http.post('/api/v1/auth/phone/request-code').send({ phone: p, purpose: 'REGISTRATION' }).expect(201);
    const reg = await http
      .post('/api/v1/auth/register/email')
      .send({ email: e, password: 'Passw0rd!', phone: p, phoneCode: first.body.data.devCode, birthDate: '1991-03-03' })
      .expect(201);
    return reg.body.data.tokens.accessToken as string;
  };

  it('запрос → доступ закрыт → восстановление в срок возвращает аккаунт', async () => {
    const token = await register();
    await http.patch('/api/v1/profiles/me').set('Authorization', `Bearer ${token}`).send({ displayName: 'Удаляемый', gender: 'MALE', cityName: 'Москва' }).expect(200);

    const req = await http.post('/api/v1/account/deletion-request').set('Authorization', `Bearer ${token}`).send({ reason: 'тест' }).expect(201);
    expect(req.body.data.status).toBe('WAITING_RECOVERY');
    expect(new Date(req.body.data.restoreDeadlineAt).getTime()).toBeGreaterThan(Date.now());

    // Все сессии отозваны: старый токен больше не работает.
    await http.get('/api/v1/profiles/me').set('Authorization', `Bearer ${token}`).expect(401);

    // Вход невозможен: аккаунт в PENDING_DELETION — но мы восстанавливаем через прямой вызов сервиса
    // (в реальном клиенте восстановление идёт по ссылке/экрану до входа и требует отдельного канала).
    const service = app.get(AccountDeletionService);
    const user = await prisma.user.findFirstOrThrow({ where: { email } });
    // Сначала убеждаемся, что пользователь действительно помечен PENDING_DELETION.
    expect(user.status).toBe('PENDING_DELETION');
    const restored = await service.cancel(user.id);
    expect(restored.restored).toBe(true);

    // После восстановления вход снова работает.
    const login = await http.post('/api/v1/auth/login/email').send({ email, password: 'Passw0rd!' }).expect(201);
    const newToken = login.body.data.tokens.accessToken as string;
    await http.get('/api/v1/profiles/me').set('Authorization', `Bearer ${newToken}`).expect(200);
    const status = await http.get('/api/v1/account/deletion-request').set('Authorization', `Bearer ${newToken}`).expect(200);
    expect(status.body.data.pending).toBe(false);
  }, 120000);

  it('очистка после истечения срока обезличивает аккаунт и не ломает вход других', async () => {
    await cleanup();
    const token = await register(2);
    const user = await prisma.user.findFirstOrThrow({ where: { email: email2 } });
    await http.post('/api/v1/account/deletion-request').set('Authorization', `Bearer ${token}`).send({}).expect(201);
    // Просрочиваем дедлайн, как будто прошло 30 дней.
    await prisma.deletionRequest.updateMany({ where: { userId: user.id }, data: { restoreDeadlineAt: new Date(Date.now() - 1000) } });
    const service = app.get(AccountDeletionService);
    const result = await service.purgeDue(10);
    expect(result.purged).toBeGreaterThanOrEqual(1);
    const purged = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(purged.status).toBe('DELETED');
    expect(purged.phoneNormalized).toBeNull();
    expect(purged.email).toContain('deleted-');
  }, 120000);
});
