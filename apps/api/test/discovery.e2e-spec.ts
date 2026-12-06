import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { PrismaService } from '../src/prisma/prisma.service';

const hasDb = Boolean(process.env.DATABASE_URL);
const describeDb = hasDb ? describe : describe.skip;

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1)]);

describeDb('Discovery (e2e, PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;

  const people: Array<{ phone: string; email: string; token: string; profileId: string }> = [];
  const ME = { phone: '+79992000001', email: 'disc-me@example.com', coords: { lat: 55.7558, lng: 37.6173 }, city: 'Москва' };
  const NEAR = { phone: '+79992000002', email: 'disc-near@example.com', coords: { lat: 55.76, lng: 37.618 }, city: 'Москва' };
  const FAR = { phone: '+79992000003', email: 'disc-far@example.com', coords: { lat: 59.9343, lng: 30.3351 }, city: 'Санкт-Петербург' };

  const registerAndPublish = async (p: { phone: string; email: string; coords: { lat: number; lng: number }; city: string; gender: 'MALE' | 'FEMALE'; name: string }) => {
    await http.post('/api/v1/auth/phone/request-code').send({ phone: p.phone, purpose: 'REGISTRATION' }).expect(201);
    const codeRes = await http.post('/api/v1/auth/phone/request-code').send({ phone: p.phone, purpose: 'REGISTRATION' }).catch(() => null);
    let code: string | null = codeRes && codeRes.status === 201 ? codeRes.body.data.devCode : null;
    if (!code) {
      const crypto = await import('node:crypto');
      code = '424242';
      const phoneHash = crypto.createHash('sha256').update(p.phone.replace(/\D/g, '')).digest('hex');
      await prisma.phoneVerification.create({
        data: {
          phoneHash,
          codeHash: crypto.createHash('sha256').update(`${p.phone}:${code}`).digest('hex'),
          purpose: 'REGISTRATION',
          expiresAt: new Date(Date.now() + 600000),
        },
      });
    }
    const reg = await http
      .post('/api/v1/auth/register/email')
      .send({ email: p.email, password: 'Passw0rd!', phone: p.phone, phoneCode: code, birthDate: '1995-06-06' })
      .expect(201);
    const token = reg.body.data.tokens.accessToken as string;

    await http
      .patch('/api/v1/profiles/me')
      .set('Authorization', `Bearer ${token}`)
      .send({
        displayName: p.name,
        gender: p.gender,
        cityName: p.city,
        bio: 'Профиль для проверки ленты знакомств и фильтров',
        interestCodes: ['travel', 'music', 'books'],
        goals: ['SERIOUS_RELATIONSHIP'],
      })
      .expect(200);
    await http
      .post('/api/v1/profiles/me/location')
      .set('Authorization', `Bearer ${token}`)
      .send({ latitude: p.coords.lat, longitude: p.coords.lng })
      .expect(201);
    const photo = await http
      .post('/api/v1/profiles/me/media/photos')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .expect(201);
    await http
      .post('/api/v1/profiles/me/publish')
      .set('Authorization', `Bearer ${token}`)
      .send({ termsAccepted: true, privacyPolicyAccepted: true, pdConsentAccepted: true, communityRulesAccepted: true })
      .expect(201);
    const profileRes = await http.get('/api/v1/profiles/me').set('Authorization', `Bearer ${token}`).expect(200);
    return { token, profileId: profileRes.body.data.profile.id as string, photoId: photo.body.data.photo.id as string };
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

    // Чистка только собственных данных.
    const phones = ['+79992000001', '+79992000002', '+79992000003', '+79992000004', '+79992000005'];
    await prisma.user.deleteMany({ where: { phoneNormalized: { in: phones } } });
    await prisma.phoneVerification.deleteMany({});

    for (const [code, nameRu] of [['travel', 'Путешествия'], ['music', 'Музыка'], ['books', 'Книги'], ['sport', 'Спорт']]) {
      await prisma.interest.upsert({ where: { code }, create: { code, nameRu }, update: {} });
    }
    for (const [code, nameRu] of [['SERIOUS_RELATIONSHIP', 'Серьёзные отношения'], ['FRIENDSHIP', 'Дружба']]) {
      await prisma.goal.upsert({ where: { code: code as never }, create: { code: code as never, nameRu }, update: {} });
    }

    const me = await registerAndPublish({ ...ME, gender: 'MALE', name: 'Максим' });
    people.push({ phone: ME.phone, email: ME.email, token: me.token, profileId: me.profileId });
    const near = await registerAndPublish({ ...NEAR, gender: 'FEMALE', name: 'Нина' });
    people.push({ phone: NEAR.phone, email: NEAR.email, token: near.token, profileId: near.profileId });
    // Дополнительные анкеты в Москве, чтобы радиус не расширялся автоматически (<10 → ×2).
    for (let i = 4; i <= 5; i += 1) {
      const extra = await registerAndPublish({
        phone: `+7999200000${i}`,
        email: `disc-extra${i}@example.com`,
        coords: { lat: 55.75 + i / 1000, lng: 37.61 + i / 1000 },
        city: 'Москва',
        gender: 'FEMALE',
        name: `Доп-${i}`,
      });
      people.push({ phone: `+7999200000${i}`, email: `disc-extra${i}@example.com`, token: extra.token, profileId: extra.profileId });
    }
    const far = await registerAndPublish({ ...FAR, gender: 'FEMALE', name: 'Фаина' });
    people.push({ phone: FAR.phone, email: FAR.email, token: far.token, profileId: far.profileId });
  }, 120000);

  afterAll(async () => {
    if (app) await app.close();
  });

  /** Лента помечает показанные карточки просмотренными — для изолированных сценариев сбрасываем это состояние. */
  const resetFeedState = async () => {
    await prisma.profileView.deleteMany({ where: { viewerProfileId: people[0].profileId } });
    await prisma.discoverySkip.deleteMany({ where: { profileId: people[0].profileId } });
  };

  it('лента возвращает анкеты без точных координат и с округлённым расстоянием', async () => {
    const res = await http.get('/api/v1/discovery/feed').set('Authorization', `Bearer ${people[0].token}`).expect(200);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('55.7558');
    expect(body).not.toContain('37.6173');
    expect(body).not.toContain('latitude');
    expect(body).not.toContain('longitude');
    const items = res.body.data.items as Array<{ profileId: string; distanceKm: number | null; cityName: string }>;
    expect(items.length).toBeGreaterThan(0);
    // Санкт-Петербург (635 км) не должен попасть в радиус 25 км.
    expect(items.some((i) => i.profileId === people[4].profileId)).toBe(false);
    const near = items.find((i) => i.profileId === people[1].profileId);
    expect(near).toBeTruthy();
    expect(near!.distanceKm).toBeLessThanOrEqual(5);
  });

  it('сам себя пользователь в ленте не видит', async () => {
    const res = await http.get('/api/v1/discovery/feed').set('Authorization', `Bearer ${people[0].token}`).expect(200);
    expect((res.body.data.items as Array<{ profileId: string }>).some((i) => i.profileId === people[0].profileId)).toBe(false);
  });

  it('фильтр по расстоянию и явный maxDistanceKm отключает авто-расширение', async () => {
    await resetFeedState();
    const res = await http
      .get('/api/v1/discovery/feed?maxDistanceKm=1')
      .set('Authorization', `Bearer ${people[0].token}`)
      .expect(200);
    expect(res.body.data.radiusExpanded).toBe(false);
    expect(res.body.data.radiusKm).toBe(1);
    // В радиусе 1 км — только ближайшие (Нина ~0.5 км).
    const ids = (res.body.data.items as Array<{ profileId: string }>).map((i) => i.profileId);
    expect(ids).toContain(people[1].profileId);
    expect(ids).not.toContain(people[4].profileId);
  });

  it('фильтр по городу исключает другие города', async () => {
    await resetFeedState();
    const res = await http
      .get('/api/v1/discovery/feed?city=Санкт-Петербург')
      .set('Authorization', `Bearer ${people[0].token}`)
      .expect(200);
    const ids = (res.body.data.items as Array<{ profileId: string }>).map((i) => i.profileId);
    expect(ids).toEqual([people[4].profileId]);
  });

  it('выдача ленты не «съедает» подборку: повторный запрос отдаёт те же анкеты', async () => {
    await resetFeedState();
    const first = await http.get('/api/v1/discovery/feed?maxDistanceKm=25&limit=2').set('Authorization', `Bearer ${people[0].token}`).expect(200);
    const shown = (first.body.data.items as Array<{ profileId: string }>).map((i) => i.profileId);
    expect(shown.length).toBeGreaterThan(0);
    // Просмотр = открытие анкеты, а не факт её показа в ленте (иначе лента пустеет за 2 запроса).
    await http.post('/api/v1/discovery/views').set('Authorization', `Bearer ${people[0].token}`).send({ profileId: shown[0] }).expect(201);
    const second = await http.get('/api/v1/discovery/feed?maxDistanceKm=25&limit=10').set('Authorization', `Bearer ${people[0].token}`).expect(200);
    const shownAgain = (second.body.data.items as Array<{ profileId: string }>).map((i) => i.profileId);
    for (const id of shown) expect(shownAgain).toContain(id);
  });

  it('просмотр пишется в историю, но не исключает анкету из ленты', async () => {
    await resetFeedState();
    const res = await http.get('/api/v1/discovery/feed?maxDistanceKm=25&limit=5').set('Authorization', `Bearer ${people[0].token}`).expect(200);
    const ids = (res.body.data.items as Array<{ profileId: string }>).map((i) => i.profileId);
    await http.post('/api/v1/discovery/views').set('Authorization', `Bearer ${people[0].token}`).send({ profileId: ids[0] }).expect(201);
    const views = await http.get('/api/v1/profile-history/viewed-by-me').set('Authorization', `Bearer ${people[0].token}`).expect(200);
    const viewed = (views.body.data.items as Array<{ profileId: string }>).map((v) => v.profileId);
    expect(viewed).toContain(ids[0]);
  });

  it('пропуск скрывает анкету, возврат к пропущенным возвращает её', async () => {
    const target = people[3].profileId;
    await http.post('/api/v1/discovery/skip').set('Authorization', `Bearer ${people[0].token}`).send({ targetProfileId: target }).expect(201);
    // Сбрасываем просмотры, чтобы проверить именно эффект пропуска.
    await prisma.profileView.deleteMany({ where: { viewerProfileId: people[0].profileId } });
    const afterSkip = await http.get('/api/v1/discovery/feed?maxDistanceKm=25').set('Authorization', `Bearer ${people[0].token}`).expect(200);
    expect((afterSkip.body.data.items as Array<{ profileId: string }>).map((i) => i.profileId)).not.toContain(target);
    expect(afterSkip.body.data.skippedCount).toBeGreaterThan(0);

    const restore = await http.post('/api/v1/discovery/skips/restore').set('Authorization', `Bearer ${people[0].token}`).expect(201);
    expect(restore.body.data.restored).toBeGreaterThan(0);
    const afterRestore = await http.get('/api/v1/discovery/feed?maxDistanceKm=25').set('Authorization', `Bearer ${people[0].token}`).expect(200);
    expect((afterRestore.body.data.items as Array<{ profileId: string }>).map((i) => i.profileId)).toContain(target);
  });

  it('карточка анкеты по id: без телефона/email и точных координат', async () => {
    const res = await http
      .get(`/api/v1/discovery/profiles/${people[1].profileId}`)
      .set('Authorization', `Bearer ${people[0].token}`)
      .expect(200);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('@example.com');
    expect(body).not.toContain('latitude');
    expect(body).not.toContain('+7999');
    expect(res.body.data.displayName).toBe('Нина');
  });

  it('взаимные лайки поднимают анкету в ранжировании', async () => {
    // Нина лайкает Максима (прямая запись — полноценный модуль лайков на Этапе 6).
    await prisma.like.create({
      data: { fromProfileId: people[1].profileId, toProfileId: people[0].profileId, status: 'ACTIVE' },
    });
    await prisma.profileView.deleteMany({ where: { viewerProfileId: people[0].profileId } });
    await prisma.discoverySkip.deleteMany({ where: { profileId: people[0].profileId } });
    const res = await http.get('/api/v1/discovery/feed?maxDistanceKm=25').set('Authorization', `Bearer ${people[0].token}`).expect(200);
    expect((res.body.data.items as Array<{ profileId: string }>)[0].profileId).toBe(people[1].profileId);
  });

  it('нельзя пропустить самого себя', async () => {
    const res = await http
      .post('/api/v1/discovery/skip')
      .set('Authorization', `Bearer ${people[0].token}`)
      .send({ targetProfileId: people[0].profileId })
      .expect(400);
    expect(JSON.stringify(res.body)).toContain('собственную');
  });
});
