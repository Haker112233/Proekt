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

interface Person {
  token: string;
  profileId: string;
  phone: string;
}

describeDb('Likes, matches & intro messages (e2e, PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const P: Record<string, Person> = {};

  const makeUser = async (tag: string, gender: 'MALE' | 'FEMALE', name: string): Promise<Person> => {
    const phone = `+79993${tag.padStart(6, '0')}`.slice(0, 14);
    await http.post('/api/v1/auth/phone/request-code').send({ phone, purpose: 'REGISTRATION' }).expect(201);
    const codeRes = await http.post('/api/v1/auth/phone/request-code').send({ phone, purpose: 'REGISTRATION' }).catch(() => null);
    let code = codeRes && codeRes.status === 201 ? (codeRes.body.data.devCode as string) : null;
    if (!code) {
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
    const reg = await http
      .post('/api/v1/auth/register/email')
      .send({ email: `${tag}@likes.test`, password: 'Passw0rd!', phone, phoneCode: code, birthDate: '1994-02-02' })
      .expect(201);
    const token = reg.body.data.tokens.accessToken as string;
    await http
      .patch('/api/v1/profiles/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ displayName: name, gender, cityName: 'Москва', bio: 'Анкета для тестов лайков и вступлений' })
      .expect(200);
    await http
      .post('/api/v1/profiles/me/media/photos')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .expect(201);
    await http
      .post('/api/v1/profiles/me/publish')
      .set('Authorization', `Bearer ${token}`)
      .send({ termsAccepted: true, privacyPolicyAccepted: true, pdConsentAccepted: true })
      .expect(201);
    const profile = await http.get('/api/v1/profiles/me').set('Authorization', `Bearer ${token}`).expect(200);
    return { token, profileId: profile.body.data.profile.id as string, phone };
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

    const tags = ['1', '2', '3', '4', '5'];
    const phones = tags.map((t) => `+79993${t.padStart(6, '0')}`.slice(0, 14));
    await prisma.user.deleteMany({ where: { phoneNormalized: { in: phones } } });
    await prisma.phoneVerification.deleteMany({});

    P.a = await makeUser('1', 'MALE', 'Алексей');
    P.b = await makeUser('2', 'FEMALE', 'Белла');
    P.c = await makeUser('3', 'MALE', 'Виктор');
    P.d = await makeUser('4', 'FEMALE', 'Дина');
    P.e = await makeUser('5', 'MALE', 'Егор');
  }, 180000);

  afterAll(async () => {
    if (app) await app.close();
  });

  it('лайк без взаимности не создаёт мэтч', async () => {
    const res = await http.post('/api/v1/likes').set('Authorization', `Bearer ${P.a.token}`).send({ targetProfileId: P.b.profileId }).expect(201);
    expect(res.body.data.matched).toBe(false);
    expect(res.body.data.matchId).toBeNull();
  });

  it('взаимный лайк создаёт мэтч и DIRECT-чат', async () => {
    const res = await http.post('/api/v1/likes').set('Authorization', `Bearer ${P.b.token}`).send({ targetProfileId: P.a.profileId }).expect(201);
    expect(res.body.data.matched).toBe(true);
    expect(res.body.data.matchId).toBeTruthy();
    expect(res.body.data.chatId).toBeTruthy();
    // Чат один на пару (directKey unique).
    const chats = await prisma.chat.count({ where: { members: { some: { profileId: P.a.profileId } } } });
    expect(chats).toBe(1);
  });

  it('повторный лайк идемпотентен (никаких дублей)', async () => {
    const res = await http.post('/api/v1/likes').set('Authorization', `Bearer ${P.a.token}`).send({ targetProfileId: P.b.profileId }).expect(201);
    expect(res.body.data.matched).toBe(true);
    const likes = await prisma.like.count({ where: { fromProfileId: P.a.profileId, toProfileId: P.b.profileId, status: 'ACTIVE' } });
    expect(likes).toBe(1);
  });

  it('параллельные лайки (10 запросов) создают ровно один активный лайк и один мэтч', async () => {
    await Promise.all(
      Array.from({ length: 10 }).map(() =>
        http.post('/api/v1/likes').set('Authorization', `Bearer ${P.c.token}`).send({ targetProfileId: P.d.profileId }),
      ),
    );
    const likes = await prisma.like.count({ where: { fromProfileId: P.c.profileId, toProfileId: P.d.profileId, status: 'ACTIVE' } });
    expect(likes).toBe(1);
    // Ответный лайк (тоже гонкой).
    await Promise.all(
      Array.from({ length: 5 }).map(() =>
        http.post('/api/v1/likes').set('Authorization', `Bearer ${P.d.token}`).send({ targetProfileId: P.c.profileId }),
      ),
    );
    const [a, b] = [P.c.profileId, P.d.profileId].sort();
    const matches = await prisma.match.count({ where: { profileAId: a, profileBId: b } });
    expect(matches).toBe(1);
  });

  it('отмена лайка деактивирует мэтч, повторный лайк создаёт новый активный лайк', async () => {
    const cancel = await http.post('/api/v1/likes/cancel').set('Authorization', `Bearer ${P.d.token}`).send({ targetProfileId: P.c.profileId }).expect(201);
    expect(cancel.body.data.cancelled).toBe(true);
    expect(cancel.body.data.matchDeactivated).toBe(true);
    // Повторный лайк (как после отмены) — разрешён частичным индексом.
    const again = await http.post('/api/v1/likes').set('Authorization', `Bearer ${P.d.token}`).send({ targetProfileId: P.c.profileId }).expect(201);
    expect(again.body.data.matched).toBe(true); // активный лайк C→D ещё стоит
    const active = await prisma.like.count({ where: { fromProfileId: P.d.profileId, toProfileId: P.c.profileId, status: 'ACTIVE' } });
    expect(active).toBe(1);
  });

  it('вкладки лайков: incoming/outgoing/mutual и счётчики', async () => {
    const incoming = await http.get('/api/v1/likes/incoming').set('Authorization', `Bearer ${P.a.token}`).expect(200);
    expect((incoming.body.data.items as Array<{ profileId: string }>).some((i) => i.profileId === P.b.profileId)).toBe(true);
    const outgoing = await http.get('/api/v1/likes/outgoing').set('Authorization', `Bearer ${P.a.token}`).expect(200);
    expect((outgoing.body.data.items as Array<{ profileId: string }>).length).toBeGreaterThan(0);
    const mutual = await http.get('/api/v1/likes/mutual').set('Authorization', `Bearer ${P.a.token}`).expect(200);
    expect((mutual.body.data.items as Array<{ profileId: string }>).length).toBeGreaterThan(0);
    const counters = await http.get('/api/v1/likes/counters').set('Authorization', `Bearer ${P.a.token}`).expect(200);
    expect(counters.body.data.incoming).toBeGreaterThanOrEqual(1);
    expect(counters.body.data.mutual).toBeGreaterThanOrEqual(1);
  });

  it('вступительное: одно на пару, с лайком, идемпотентность по ключу', async () => {
    const res = await http
      .post('/api/v1/intro-messages')
      .set('Authorization', `Bearer ${P.e.token}`)
      .send({ targetProfileId: P.b.profileId, type: 'TEXT', text: 'Привет! Как проходит вечер?', idempotencyKey: 'intro-key-1' })
      .expect(201);
    expect(res.body.data.created).toBe(true);
    expect(res.body.data.intro.status).toBe('PENDING');

    // Повтор с тем же ключом — тот же объект, без дубля.
    const again = await http
      .post('/api/v1/intro-messages')
      .set('Authorization', `Bearer ${P.e.token}`)
      .send({ targetProfileId: P.b.profileId, type: 'TEXT', text: 'Привет! Как проходит вечер?', idempotencyKey: 'intro-key-1' })
      .expect(201);
    expect(again.body.data.created).toBe(false);
    expect(again.body.data.intro.id).toBe(res.body.data.intro.id);

    // Новый ключ, но вторая попытка на ту же пару — отказ (одно вступление на пару).
    const second = await http
      .post('/api/v1/intro-messages')
      .set('Authorization', `Bearer ${P.e.token}`)
      .send({ targetProfileId: P.b.profileId, type: 'TEXT', text: 'Второе сообщение', idempotencyKey: 'intro-key-2' })
      .expect(409);
    expect(JSON.stringify(second.body)).toContain('одно на пару');

    // Лайк появился вместе со вступлением.
    const like = await prisma.like.findFirst({ where: { fromProfileId: P.e.profileId, toProfileId: P.b.profileId, status: 'ACTIVE' } });
    expect(like).toBeTruthy();
  });

  it('обход отменой лайка невозможен: после cancel новое вступление запрещено', async () => {
    await http.post('/api/v1/likes/cancel').set('Authorization', `Bearer ${P.e.token}`).send({ targetProfileId: P.b.profileId }).expect(201);
    await http.post('/api/v1/likes').set('Authorization', `Bearer ${P.e.token}`).send({ targetProfileId: P.b.profileId }).expect(201);
    const res = await http
      .post('/api/v1/intro-messages')
      .set('Authorization', `Bearer ${P.e.token}`)
      .send({ targetProfileId: P.b.profileId, type: 'TEXT', text: 'Ещё попытка', idempotencyKey: 'intro-key-3' })
      .expect(409);
    expect(JSON.stringify(res.body)).toContain('одно на пару');
  });

  it('параллельные вступительные (5 запросов) — создаётся ровно одно', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }).map((_, i) =>
        http
          .post('/api/v1/intro-messages')
          .set('Authorization', `Bearer ${P.c.token}`)
          .send({ targetProfileId: P.b.profileId, type: 'TEXT', text: `Конкурентное ${i}`, idempotencyKey: `race-${i}` }),
      ),
    );
    const createdCount = results.filter((r) => r.status === 201 && r.body.data.created === true).length;
    const conflictCount = results.filter((r) => r.status === 409).length;
    expect(createdCount).toBe(1);
    expect(conflictCount).toBe(4);
    const rows = await prisma.introMessage.count({ where: { fromProfileId: P.c.profileId, toProfileId: P.b.profileId } });
    expect(rows).toBe(1);
  });

  it('получатель принимает вступление → мэтч и чат; статус REPLIED', async () => {
    const incoming = await http.get('/api/v1/intro-messages/incoming').set('Authorization', `Bearer ${P.b.token}`).expect(200);
    const pending = (incoming.body.data as Array<{ id: string; fromProfileId: string; status: string }>).find(
      (i) => i.fromProfileId === P.c.profileId && i.status === 'PENDING',
    );
    expect(pending).toBeTruthy();
    const accept = await http
      .post(`/api/v1/intro-messages/${pending!.id}/accept`)
      .set('Authorization', `Bearer ${P.b.token}`)
      .expect(201);
    expect(accept.body.data.status).toBe('REPLIED');
    expect(accept.body.data.like.matched).toBe(true);
    expect(accept.body.data.like.chatId).toBeTruthy();
  });

  it('отклонение вступления: статус DECLINED, повторно принять нельзя', async () => {
    const incoming = await http.get('/api/v1/intro-messages/incoming?status=PENDING').set('Authorization', `Bearer ${P.b.token}`).expect(200);
    const target = (incoming.body.data as Array<{ id: string; fromProfileId: string }>).find((i) => i.fromProfileId === P.e.profileId);
    expect(target).toBeTruthy();
    const dec = await http.post(`/api/v1/intro-messages/${target!.id}/decline`).set('Authorization', `Bearer ${P.b.token}`).expect(201);
    expect(dec.body.data.status).toBe('DECLINED');
    const accept = await http.post(`/api/v1/intro-messages/${target!.id}/accept`).set('Authorization', `Bearer ${P.b.token}`).expect(400);
    expect(JSON.stringify(accept.body)).toContain('DECLINED');
  });

  it('нельзя лайкнуть самого себя и отправить вступление себе', async () => {
    await http.post('/api/v1/likes').set('Authorization', `Bearer ${P.a.token}`).send({ targetProfileId: P.a.profileId }).expect(400);
    await http
      .post('/api/v1/intro-messages')
      .set('Authorization', `Bearer ${P.a.token}`)
      .send({ targetProfileId: P.a.profileId, type: 'TEXT', text: 'я', idempotencyKey: 'self' })
      .expect(400);
  });

  it('вступление после мэтча запрещено (общение идёт в чате)', async () => {
    const res = await http
      .post('/api/v1/intro-messages')
      .set('Authorization', `Bearer ${P.e.token}`)
      .send({ targetProfileId: P.d.profileId, type: 'TEXT', text: 'привет', idempotencyKey: 'after-match' });
    // E и D не в мэтче — но проверим сценарий через пару A/B (они в мэтче).
    const res2 = await http
      .post('/api/v1/intro-messages')
      .set('Authorization', `Bearer ${P.a.token}`)
      .send({ targetProfileId: P.b.profileId, type: 'TEXT', text: 'мы уже в мэтче', idempotencyKey: 'matched-pair' })
      .expect(400);
    expect(JSON.stringify(res2.body)).toContain('мэтче');
    void res;
  });
});
