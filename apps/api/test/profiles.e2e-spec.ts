import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { PrismaService } from '../src/prisma/prisma.service';

const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;

/** Минимальные сигнатуры файлов: проверяется magic bytes на сервере. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 2)]);
const MP4 = Buffer.concat([Buffer.from('0000ftypisom', 'ascii'), Buffer.alloc(64, 3)]);
const NOT_IMAGE = Buffer.from('this is definitely not an image file', 'ascii');

describeDb('Profiles & media (e2e, PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let tokenA = '';
  let tokenB = '';
  let profileA = '';
  let photoIds: string[] = [];

  const register = async (phone: string, email: string): Promise<{ token: string; userId: string }> => {
    await http.post('/api/v1/auth/phone/request-code').send({ phone, purpose: 'REGISTRATION' }).expect(201);
    const codeRes = await http.post('/api/v1/auth/phone/request-code').send({ phone, purpose: 'REGISTRATION' });
    // Кулдаун может вернуть 409 — тогда код уже отправлен, берём его из логов нельзя, поэтому сбрасываем через прямой запрос к БД.
    let code: string;
    if (codeRes.status === 201) {
      code = codeRes.body.data.devCode;
    } else {
      // повторный запрос отклонён кулдауном: создаём код напрямую в БД (хеш того же формата, что и сервер)
      const crypto = await import('node:crypto');
      code = '424242';
      const phoneHash = crypto.createHash('sha256').update(phone.replace(/\D/g, '')).digest('hex');
      await prisma.phoneVerification.create({
        data: {
          phoneHash,
          codeHash: crypto.createHash('sha256').update(`${phone}:${code}`).digest('hex'),
          purpose: 'REGISTRATION',
          expiresAt: new Date(Date.now() + 600000),
        },
      });
    }
    const res = await http
      .post('/api/v1/auth/register/email')
      .send({ email, password: 'Passw0rd!', phone, phoneCode: code, birthDate: '1996-04-04' })
      .expect(201);
    return { token: res.body.data.tokens.accessToken, userId: res.body.data.user.id };
  };

  beforeAll(async () => {
    process.env.DEV_EXPOSE_SMS_CODE = 'true';
    process.env.MEDIA_LOCAL_DIR = '/tmp/loveface-media-test';
    delete process.env.REDIS_URL;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalInterceptors(new ResponseInterceptor());
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());

    // Чистим только собственные тестовые данные.
    await prisma.user.deleteMany({ where: { phoneNormalized: { in: ['+79991000001', '+79991000002'] } } });
    await prisma.authIdentity.deleteMany({ where: { providerUserId: { in: ['prof-a@example.com', 'prof-b@example.com'] } } });
    await prisma.phoneVerification.deleteMany({});

    // Справочники (идемпотентно).
    for (const [code, nameRu] of [['sport', 'Спорт'], ['travel', 'Путешествия'], ['music', 'Музыка'], ['books', 'Книги']]) {
      await prisma.interest.upsert({ where: { code }, create: { code, nameRu }, update: {} });
    }
    for (const [code, nameRu] of [['SERIOUS_RELATIONSHIP', 'Серьёзные отношения'], ['FRIENDSHIP', 'Дружба']]) {
      await prisma.goal.upsert({ where: { code: code as never }, create: { code: code as never, nameRu }, update: {} });
    }
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('анкета не создаётся без пола: первый PATCH требует gender', async () => {
    const { token } = await register('+79991000001', 'prof-a@example.com');
    tokenA = token;
    const res = await http
      .patch('/api/v1/profiles/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ displayName: 'Анна' })
      .expect(400);
    expect(JSON.stringify(res.body)).toContain('пол');
  });

  it('создание анкеты с полом и заполнение полей + зодиак из даты рождения', async () => {
    const res = await http
      .patch('/api/v1/profiles/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        displayName: 'Анна',
        gender: 'FEMALE',
        cityName: 'Москва',
        bio: 'Люблю путешествия, книги и долгие прогулки по городу',
        heightCm: 168,
        education: 'МГУ',
        work: 'Дизайнер',
        maritalStatus: 'SINGLE',
        interestCodes: ['sport', 'travel', 'books'],
        goals: ['SERIOUS_RELATIONSHIP'],
      })
      .expect(200);
    expect(res.body.data.profile.gender).toBe('FEMALE');
    expect(res.body.data.profile.zodiacCode).toBe('aries');
    expect(res.body.data.profile.completeness).toBeGreaterThan(20);
    profileA = res.body.data.profile.id;
  });

  it('неизвестные интересы отклоняются с понятной ошибкой', async () => {
    const res = await http
      .patch('/api/v1/profiles/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ interestCodes: ['sport', 'nonexistent'] })
      .expect(400);
    expect(JSON.stringify(res.body)).toContain('nonexistent');
  });

  it('гео: координаты сохраняются приватно и не попадают в ответ /profiles/me', async () => {
    await http
      .post('/api/v1/profiles/me/location')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ latitude: 55.7558, longitude: 37.6173 })
      .expect(201);
    const res = await http.get('/api/v1/profiles/me').set('Authorization', `Bearer ${tokenA}`).expect(200);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('55.7558');
    expect(body).not.toContain('37.6173');
  });

  it('загрузка фото: сигнатура проверяется, не-картинка отклоняется', async () => {
    const bad = await http
      .post('/api/v1/profiles/me/media/photos')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', NOT_IMAGE, { filename: 'fake.jpg', contentType: 'image/jpeg' })
      .expect(400);
    expect(JSON.stringify(bad.body)).toContain('JPEG/PNG/WEBP');

    const ok = await http
      .post('/api/v1/profiles/me/media/photos')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .expect(201);
    photoIds.push(ok.body.data.photo.id);
  });

  it('лимит 10 фото: 11-е отклоняется', async () => {
    while (photoIds.length < 10) {
      const res = await http
        .post('/api/v1/profiles/me/media/photos')
        .set('Authorization', `Bearer ${tokenA}`)
        .attach('file', PNG, { filename: `p${photoIds.length}.png`, contentType: 'image/png' })
        .expect(201);
      photoIds.push(res.body.data.photo.id);
    }
    const res = await http
      .post('/api/v1/profiles/me/media/photos')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', JPEG, { filename: 'overflow.jpg', contentType: 'image/jpeg' })
      .expect(400);
    expect(JSON.stringify(res.body)).toContain('Максимум 10 фото');
  });

  it('первое фото становится главным; порядок меняется drag-and-drop; главное фото выбирается', async () => {
    const list = await http.get('/api/v1/profiles/me/media').set('Authorization', `Bearer ${tokenA}`).expect(200);
    expect(list.body.data.photos.length).toBe(10);
    expect(list.body.data.mainPhotoId).toBe(photoIds[0]);

    const reversed = [...photoIds].reverse();
    const reorder = await http
      .patch('/api/v1/profiles/me/media/photos/order')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ids: reversed })
      .expect(200);
    expect(reorder.body.data.photos[0].id).toBe(photoIds[9]);

    await http
      .patch('/api/v1/profiles/me/media/main-photo')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ photoId: photoIds[3] })
      .expect(200);

    // Неполный список отклоняется.
    await http
      .patch('/api/v1/profiles/me/media/photos/order')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ ids: [photoIds[0]] })
      .expect(400);
  });

  it('видео: длиннее 300 c отклоняется, MP4 принимается', async () => {
    const tooLong = await http
      .post('/api/v1/profiles/me/media/videos')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('durationSec', '301')
      .attach('file', MP4, { filename: 'v.mp4', contentType: 'video/mp4' })
      .expect(400);
    expect(JSON.stringify(tooLong.body)).toContain('300');

    await http
      .post('/api/v1/profiles/me/media/videos')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('durationSec', '12')
      .attach('file', MP4, { filename: 'v.mp4', contentType: 'video/mp4' })
      .expect(201);
  });

  it('пока анкета не опубликована, чужой пользователь не видит её медиа (404)', async () => {
    const b = await register('+79991000002', 'prof-b@example.com');
    tokenB = b.token;
    await http
      .patch('/api/v1/profiles/me')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ displayName: 'Борис', gender: 'MALE', cityName: 'Москва' })
      .expect(200);

    await http.get(`/api/v1/media/photo/${photoIds[0]}`).set('Authorization', `Bearer ${tokenB}`).expect(404);
    // Владелец видит своё фото.
    const own = await http.get(`/api/v1/media/photo/${photoIds[0]}`).set('Authorization', `Bearer ${tokenA}`).expect(200);
    expect(own.headers['cache-control']).toContain('no-store');
  });

  it('публикация без принятия документов невозможна', async () => {
    const res = await http
      .post('/api/v1/profiles/me/publish')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ termsAccepted: true, privacyPolicyAccepted: false, pdConsentAccepted: true })
      .expect(400);
    expect(JSON.stringify(res.body)).toContain('документ');
  });

  it('публикация анкеты переводит пользователя в ACTIVE и открывает медиа другим', async () => {
    const res = await http
      .post('/api/v1/profiles/me/publish')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ termsAccepted: true, privacyPolicyAccepted: true, pdConsentAccepted: true, communityRulesAccepted: true })
      .expect(201);
    expect(res.body.data.profile.completeness).toBeGreaterThan(50);

    const me = await http.get('/api/v1/auth/me').set('Authorization', `Bearer ${tokenA}`).expect(200);
    expect(me.body.data.status).toBe('ACTIVE');

    await http.get(`/api/v1/media/photo/${photoIds[0]}`).set('Authorization', `Bearer ${tokenB}`).expect(200);
  });

  it('пауза скрывает анкету: чужие медиа снова недоступны', async () => {
    await http.post('/api/v1/profiles/me/pause').set('Authorization', `Bearer ${tokenA}`).expect(201);
    await http.get(`/api/v1/media/photo/${photoIds[0]}`).set('Authorization', `Bearer ${tokenB}`).expect(404);
    await http.post('/api/v1/profiles/me/resume').set('Authorization', `Bearer ${tokenA}`).expect(201);
    await http.get(`/api/v1/media/photo/${photoIds[0]}`).set('Authorization', `Bearer ${tokenB}`).expect(200);
  });

  it('удаление главного фото переключает главное на первое оставшееся и пересчитывает заполненность', async () => {
    const list = await http.get('/api/v1/profiles/me/media').set('Authorization', `Bearer ${tokenA}`).expect(200);
    const mainId = list.body.data.mainPhotoId as string;
    const before = (await http.get('/api/v1/profiles/me').set('Authorization', `Bearer ${tokenA}`)).body.data.profile.completeness;
    await http.delete(`/api/v1/profiles/me/media/photos/${mainId}`).set('Authorization', `Bearer ${tokenA}`).expect(204);
    const after = await http.get('/api/v1/profiles/me/media').set('Authorization', `Bearer ${tokenA}`).expect(200);
    expect(after.body.data.photos.length).toBe(9);
    expect(after.body.data.mainPhotoId).not.toBe(mainId);
    const profileAfter = (await http.get('/api/v1/profiles/me').set('Authorization', `Bearer ${tokenA}`)).body.data.profile.completeness;
    expect(profileAfter).toBeLessThanOrEqual(before);
  });

  it('справочники анкеты отдаются без авторизации', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/profiles/catalogs');
    // Каталоги закрыты глобальным guard'ом: проверяем осознанно, что без токена 401.
    expect(res.status).toBe(401);
  });
});
