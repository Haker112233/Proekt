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
const OGG = Buffer.concat([Buffer.from('OggS', 'ascii'), Buffer.alloc(64, 7)]);

describeDb('Chats & messages (e2e, PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  const U: Record<string, { token: string; profileId: string }> = {};
  let chatId = '';

  const makeUser = async (tag: string, name: string, gender: 'MALE' | 'FEMALE') => {
    const phone = `+79995${tag.padStart(6, '0')}`.slice(0, 14);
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
      .send({ email: `chat-${tag}@test.local`, password: 'Passw0rd!', phone, phoneCode: code, birthDate: '1992-02-02' })
      .expect(201);
    const token = reg.body.data.tokens.accessToken as string;
    await http.patch('/api/v1/profiles/me').set('Authorization', `Bearer ${token}`).send({ displayName: name, gender, cityName: 'Москва', bio: 'Профиль для тестов чатов и сообщений' }).expect(200);
    await http.post('/api/v1/profiles/me/media/photos').set('Authorization', `Bearer ${token}`).attach('file', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' }).expect(201);
    await http.post('/api/v1/profiles/me/publish').set('Authorization', `Bearer ${token}`).send({ termsAccepted: true, privacyPolicyAccepted: true, pdConsentAccepted: true }).expect(201);
    const profile = await http.get('/api/v1/profiles/me').set('Authorization', `Bearer ${token}`).expect(200);
    return { token, profileId: profile.body.data.profile.id as string };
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

    const phones = ['+79995000001', '+79995000002', '+79995000003'];
    await prisma.user.deleteMany({ where: { phoneNormalized: { in: phones } } });
    await prisma.phoneVerification.deleteMany({});

    U.a = await makeUser('1', 'Антон', 'MALE');
    U.b = await makeUser('2', 'Бэла', 'FEMALE');
    U.c = await makeUser('3', 'Семён', 'MALE');

    // Мэтч A↔B → DIRECT-чат.
    await http.post('/api/v1/likes').set('Authorization', `Bearer ${U.a.token}`).send({ targetProfileId: U.b.profileId }).expect(201);
    const m = await http.post('/api/v1/likes').set('Authorization', `Bearer ${U.b.token}`).send({ targetProfileId: U.a.profileId }).expect(201);
    chatId = m.body.data.chatId as string;
    expect(chatId).toBeTruthy();
  }, 120000);

  afterAll(async () => {
    if (app) await app.close();
  });

  it('посторонний не имеет доступа к чужому чату (IDOR)', async () => {
    await http.get(`/api/v1/chats/${chatId}/messages`).set('Authorization', `Bearer ${U.c.token}`).expect(404);
    await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.c.token}`)
      .send({ type: 'TEXT', text: 'взлом', clientMessageId: 'x1' })
      .expect(404);
  });

  it('отправка текста, идемпотентность по clientMessageId (в т.ч. параллельно)', async () => {
    const res = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.a.token}`)
      .send({ type: 'TEXT', text: 'Привет!', clientMessageId: 'm-1' })
      .expect(201);
    expect(res.body.data.duplicate).toBe(false);

    const dup = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.a.token}`)
      .send({ type: 'TEXT', text: 'Привет!', clientMessageId: 'm-1' })
      .expect(201);
    expect(dup.body.data.duplicate).toBe(true);
    expect(dup.body.data.message.id).toBe(res.body.data.message.id);

    // Параллельная отправка с одним и тем же ключом.
    const results = await Promise.all(
      Array.from({ length: 5 }).map(() =>
        http
          .post(`/api/v1/chats/${chatId}/messages`)
          .set('Authorization', `Bearer ${U.a.token}`)
          .send({ type: 'TEXT', text: 'Гонка', clientMessageId: 'race-1' }),
      ),
    );
    const ids = new Set(results.map((r) => r.body.data?.message?.id));
    expect(ids.size).toBe(1);
    const count = await prisma.message.count({ where: { chatId, clientMessageId: 'race-1' } });
    expect(count).toBe(1);
  });

  it('ответ на сообщение и история в порядке возрастания', async () => {
    const first = await prisma.message.findFirstOrThrow({ where: { chatId, clientMessageId: 'm-1' } });
    await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.b.token}`)
      .send({ type: 'TEXT', text: 'Привет! Как дела?', clientMessageId: 'm-2', replyToId: first.id })
      .expect(201);

    const history = await http.get(`/api/v1/chats/${chatId}/messages`).set('Authorization', `Bearer ${U.a.token}`).expect(200);
    const items = history.body.data.items as Array<{ clientMessageId?: string; text: string; replyToId: string | null; createdAt: string }>;
    expect(items.length).toBeGreaterThanOrEqual(2);
    expect(items[items.length - 1].text).toBe('Привет! Как дела?');
    expect(items[items.length - 1].replyToId).toBe(first.id);
    // Порядок по возрастанию времени.
    const times = items.map((i) => new Date(i.createdAt).getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('голосовое сообщение с длительностью и запрет >300 c; чужой тип файла отклоняется', async () => {
    const ok = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.a.token}`)
      .field('type', 'VOICE')
      .field('clientMessageId', 'voice-1')
      .field('durationSec', '12')
      .attach('file', OGG, { filename: 'v.ogg', contentType: 'audio/ogg' })
      .expect(201);
    expect(ok.body.data.message.attachments[0].kind).toBe('VOICE');

    await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.a.token}`)
      .field('type', 'VOICE')
      .field('clientMessageId', 'voice-long')
      .field('durationSec', '301')
      .attach('file', OGG, { filename: 'v.ogg', contentType: 'audio/ogg' })
      .expect(400);

    await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.a.token}`)
      .field('type', 'PHOTO')
      .field('clientMessageId', 'fake-photo')
      .attach('file', Buffer.from('not an image'), { filename: 'x.jpg', contentType: 'image/jpeg' })
      .expect(400);
  });

  it('редактировать/удалить у всех может только автор', async () => {
    const msg = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.a.token}`)
      .send({ type: 'TEXT', text: 'черновик', clientMessageId: 'edit-1' })
      .expect(201);
    const id = msg.body.data.message.id as string;

    await http.patch(`/api/v1/messages/${id}`).set('Authorization', `Bearer ${U.b.token}`).send({ text: 'чужое' }).expect(403);
    const edited = await http.patch(`/api/v1/messages/${id}`).set('Authorization', `Bearer ${U.a.token}`).send({ text: 'исправлено' }).expect(200);
    expect(edited.body.data.text).toBe('исправлено');
    expect(edited.body.data.editedAt).toBeTruthy();

    await http.delete(`/api/v1/messages/${id}`).set('Authorization', `Bearer ${U.b.token}`).send({ scope: 'everyone' }).expect(403);
    const del = await http.delete(`/api/v1/messages/${id}`).set('Authorization', `Bearer ${U.a.token}`).send({ scope: 'everyone' }).expect(200);
    expect(del.body.data.deleted).toBe(true);
    const history = await http.get(`/api/v1/chats/${chatId}/messages`).set('Authorization', `Bearer ${U.b.token}`).expect(200);
    const found = (history.body.data.items as Array<{ id: string; deleted: boolean; text: string | null }>).find((i) => i.id === id);
    expect(found?.deleted).toBe(true);
    expect(found?.text).toBeNull();
  });

  it('удаление «у себя» скрывает сообщение только у меня', async () => {
    const msg = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.a.token}`)
      .send({ type: 'TEXT', text: 'только для меня', clientMessageId: 'hide-1' })
      .expect(201);
    const id = msg.body.data.message.id as string;
    await http.delete(`/api/v1/messages/${id}`).set('Authorization', `Bearer ${U.a.token}`).send({ scope: 'me' }).expect(200);

    const mine = await http.get(`/api/v1/chats/${chatId}/messages`).set('Authorization', `Bearer ${U.a.token}`).expect(200);
    expect((mine.body.data.items as Array<{ id: string }>).some((i) => i.id === id)).toBe(false);
    const peers = await http.get(`/api/v1/chats/${chatId}/messages`).set('Authorization', `Bearer ${U.b.token}`).expect(200);
    expect((peers.body.data.items as Array<{ id: string }>).some((i) => i.id === id)).toBe(true);
  });

  it('одноразовое медиа: получатель открывает один раз, второй раз 410; отправитель видит до открытия', async () => {
    const msg = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.a.token}`)
      .field('type', 'PHOTO')
      .field('clientMessageId', 'viewonce-1')
      .field('viewOnce', 'true')
      .attach('file', JPEG, { filename: 'v.jpg', contentType: 'image/jpeg' })
      .expect(201);
    const attId = msg.body.data.message.attachments[0].id as string;

    // Отправитель открывает своё до получателя — доступно.
    await http.get(`/api/v1/messages/attachments/${attId}`).set('Authorization', `Bearer ${U.a.token}`).expect(200);
    // Получатель открывает первый раз.
    await http.get(`/api/v1/messages/attachments/${attId}`).set('Authorization', `Bearer ${U.b.token}`).expect(200);
    // Второй раз — 410.
    await http.get(`/api/v1/messages/attachments/${attId}`).set('Authorization', `Bearer ${U.b.token}`).expect(410);
    // В истории у получателя отмечено opened.
    const history = await http.get(`/api/v1/chats/${chatId}/messages`).set('Authorization', `Bearer ${U.b.token}`).expect(200);
    const item = (history.body.data.items as Array<{ attachments: Array<{ id: string; viewOnce: boolean; opened: boolean }> }>).find((m) => m.attachments.some((a) => a.id === attId));
    expect(item!.attachments.find((a) => a.id === attId)!.opened).toBe(true);
  });

  it('статус прочтения: после markRead собеседник видит read=true', async () => {
    const msg = await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.a.token}`)
      .send({ type: 'TEXT', text: 'прочитай меня', clientMessageId: 'read-1' })
      .expect(201);
    const id = msg.body.data.message.id as string;

    const before = await http.get(`/api/v1/messages/status?chatId=${chatId}&ids=${id}`).set('Authorization', `Bearer ${U.a.token}`).expect(200);
    expect(before.body.data.read).toBe(false);

    await new Promise((r) => setTimeout(r, 20));
    await http.post(`/api/v1/chats/${chatId}/read`).set('Authorization', `Bearer ${U.b.token}`).send({}).expect(201);
    const after = await http.get(`/api/v1/messages/status?chatId=${chatId}&ids=${id}`).set('Authorization', `Bearer ${U.a.token}`).expect(200);
    expect(after.body.data.read).toBe(true);
  });

  it('список чатов: непрочитанные, закрепление сверху, поиск', async () => {
    const list = await http.get('/api/v1/chats').set('Authorization', `Bearer ${U.a.token}`).expect(200);
    const chat = (list.body.data as Array<{ chatId: string; peer: { displayName: string }; isPinned: boolean }>).find((c) => c.chatId === chatId);
    expect(chat).toBeTruthy();
    expect(chat!.peer.displayName).toBe('Бэла');

    await http.patch(`/api/v1/chats/${chatId}/pin`).set('Authorization', `Bearer ${U.a.token}`).send({ pinned: true }).expect(200);
    const pinned = await http.get('/api/v1/chats?pinned=true').set('Authorization', `Bearer ${U.a.token}`).expect(200);
    expect((pinned.body.data as Array<{ chatId: string }>).some((c) => c.chatId === chatId)).toBe(true);

    const search = await http.get('/api/v1/chats?query=Бэла').set('Authorization', `Bearer ${U.a.token}`).expect(200);
    expect((search.body.data as Array<{ chatId: string }>).length).toBe(1);
    const nohits = await http.get('/api/v1/chats?query=Несуществующий').set('Authorization', `Bearer ${U.a.token}`).expect(200);
    expect((nohits.body.data as Array<unknown>).length).toBe(0);
  });

  it('очистка истории у себя: сообщения не видны мне, у собеседника остаются', async () => {
    await http.delete(`/api/v1/chats/${chatId}/history`).set('Authorization', `Bearer ${U.a.token}`).expect(200);
    const mine = await http.get(`/api/v1/chats/${chatId}/messages`).set('Authorization', `Bearer ${U.a.token}`).expect(200);
    expect((mine.body.data.items as Array<unknown>).length).toBe(0);
    const peers = await http.get(`/api/v1/chats/${chatId}/messages`).set('Authorization', `Bearer ${U.b.token}`).expect(200);
    expect((peers.body.data.items as Array<unknown>).length).toBeGreaterThan(0);
  });

  it('блокировка: чат недоступен для общения (Этап 8 guard)', async () => {
    // Блокировку ставим напрямую (модуль блокировок — Этап 10/11), проверяем поведение чата.
    const blocker = await prisma.profile.findUniqueOrThrow({ where: { id: U.b.profileId } });
    void blocker;
    await prisma.block.create({ data: { blockerProfileId: U.b.profileId, blockedProfileId: U.a.profileId } });
    await http.get(`/api/v1/chats/${chatId}/messages`).set('Authorization', `Bearer ${U.a.token}`).expect(403);
    await http
      .post(`/api/v1/chats/${chatId}/messages`)
      .set('Authorization', `Bearer ${U.a.token}`)
      .send({ type: 'TEXT', text: 'блок', clientMessageId: 'blocked-1' })
      .expect(403);
    await prisma.block.deleteMany({ where: { blockerProfileId: U.b.profileId, blockedProfileId: U.a.profileId } });
  });
});
