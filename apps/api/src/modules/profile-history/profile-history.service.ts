import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ErrorCodes, badRequest } from '../../common/errors/app-error';
import { ageFromBirthDate, distanceKm, roundDistance } from '../../common/utils/profile.util';
import { PrismaService } from '../../prisma/prisma.service';

export interface SeenCard {
  profileId: string;
  displayName: string;
  age: number | null;
  cityName: string | null;
  distanceKm: number | null;
  mainPhotoId: string | null;
  viewedAt: Date;
  /** Сколько раз смотрел (для «кто смотрел меня»). */
  times: number;
}

export interface HistoryPage {
  items: SeenCard[];
  nextCursor: string | null;
  total: number;
}

/**
 * История просмотров — отдельная страница (ТЗ):
 * «кого смотрел я» и «кто смотрел меня». Список строится по ProfileView;
 * точные координаты не отдаются, только округлённое расстояние.
 * Приватность: скрытые (pause) анкеты не показываются; блокировки исключаются.
 */
@Injectable()
export class ProfileHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  private async me(userId: string) {
    const profile = await this.prisma.profile.findUnique({ where: { userId }, include: { location: true } });
    if (!profile) throw badRequest('Сначала заполните анкету', ErrorCodes.VALIDATION);
    return profile;
  }

  private async blockedProfileIds(myProfileId: string): Promise<Set<string>> {
    const links = await this.prisma.block.findMany({
      where: { OR: [{ blockerProfileId: myProfileId }, { blockedProfileId: myProfileId }] },
      select: { blockerProfileId: true, blockedProfileId: true },
    });
    const set = new Set<string>();
    for (const l of links) set.add(l.blockerProfileId === myProfileId ? l.blockedProfileId : l.blockerProfileId);
    return set;
  }

  /**
   * «Кто смотрел меня»: уникальные зрители, последний просмотр, число раз.
   * Prisma groupBy не поддерживает cursor, поэтому используется offset-пагинация
   * с детерминированным порядком (последний просмотр, затем id).
   */
  async viewedMe(userId: string, cursor?: string, limit = 20): Promise<HistoryPage> {
    const me = await this.me(userId);
    const take = Math.min(Math.max(limit, 1), 50);
    const offset = cursor ? Math.max(0, Number(cursor) || 0) : 0;
    const blocked = await this.blockedProfileIds(me.id);

    const grouped = await this.prisma.profileView.groupBy({
      by: ['viewerProfileId'],
      where: { viewedProfileId: me.id, viewerProfileId: { notIn: [...blocked] } },
      _max: { createdAt: true },
      _count: { _all: true },
      orderBy: [{ _max: { createdAt: 'desc' } }, { viewerProfileId: 'asc' }],
      take: take + 1,
      skip: offset,
    });
    const page = grouped.slice(0, take);
    const rows = await this.prisma.profile.findMany({
      where: { id: { in: page.map((g) => g.viewerProfileId) }, isPaused: false, user: { status: 'ACTIVE' } },
      include: { user: { select: { birthDate: true } }, location: true },
    });
    return this.buildPage(
      me,
      page.map((g) => ({ profileId: g.viewerProfileId, at: g._max.createdAt!, times: g._count._all })),
      rows,
      grouped.length > take ? String(offset + take) : null,
      await this.totalViewedMe(me.id, blocked),
    );
  }

  /** «Кого смотрел я» (offset-пагинация по тем же причинам, что и выше). */
  async viewedByMe(userId: string, cursor?: string, limit = 20): Promise<HistoryPage> {
    const me = await this.me(userId);
    const take = Math.min(Math.max(limit, 1), 50);
    const offset = cursor ? Math.max(0, Number(cursor) || 0) : 0;
    const blocked = await this.blockedProfileIds(me.id);
    const grouped = await this.prisma.profileView.groupBy({
      by: ['viewedProfileId'],
      where: { viewerProfileId: me.id, viewedProfileId: { notIn: [...blocked] } },
      _max: { createdAt: true },
      _count: { _all: true },
      orderBy: [{ _max: { createdAt: 'desc' } }, { viewedProfileId: 'asc' }],
      take: take + 1,
      skip: offset,
    });
    const page = grouped.slice(0, take);
    const rows = await this.prisma.profile.findMany({
      where: { id: { in: page.map((g) => g.viewedProfileId) }, user: { status: 'ACTIVE' } },
      include: { user: { select: { birthDate: true } }, location: true },
    });
    return this.buildPage(
      me,
      page.map((g) => ({ profileId: g.viewedProfileId, at: g._max.createdAt!, times: g._count._all })),
      rows,
      grouped.length > take ? String(offset + take) : null,
      await this.totalViewedByMe(me.id, blocked),
    );
  }

  /** Полная история «кто смотрел меня» с очисткой — пользователь может удалить свою историю. */
  async clearViewedMe(userId: string): Promise<{ cleared: number }> {
    const me = await this.me(userId);
    const res = await this.prisma.profileView.deleteMany({ where: { viewedProfileId: me.id } });
    return { cleared: res.count };
  }

  async clearViewedByMe(userId: string): Promise<{ cleared: number }> {
    const me = await this.me(userId);
    const res = await this.prisma.profileView.deleteMany({ where: { viewerProfileId: me.id } });
    return { cleared: res.count };
  }

  private async totalViewedMe(profileId: string, blocked: Set<string>): Promise<number> {
    return this.prisma.profileView
      .findMany({
        where: { viewedProfileId: profileId, viewerProfileId: { notIn: [...blocked] } },
        distinct: ['viewerProfileId'],
        select: { viewerProfileId: true },
      })
      .then((r) => r.length);
  }

  private async totalViewedByMe(profileId: string, blocked: Set<string>): Promise<number> {
    return this.prisma.profileView
      .findMany({
        where: { viewerProfileId: profileId, viewedProfileId: { notIn: [...blocked] } },
        distinct: ['viewedProfileId'],
        select: { viewedProfileId: true },
      })
      .then((r) => r.length);
  }

  private buildPage(
    me: { id: string; location: { latitude: Prisma.Decimal | number; longitude: Prisma.Decimal | number } | null },
    meta: Array<{ profileId: string; at: Date; times: number }>,
    rows: Array<{ id: string; displayName: string; cityName: string | null; mainPhotoId: string | null; location: { latitude: Prisma.Decimal | number; longitude: Prisma.Decimal | number } | null; user: { birthDate: Date | null } }>,
    nextCursor: string | null,
    total: number,
  ): HistoryPage {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const myLat = me.location ? Number(me.location.latitude) : null;
    const myLng = me.location ? Number(me.location.longitude) : null;
    const items: SeenCard[] = [];
    for (const m of meta) {
      const row = byId.get(m.profileId);
      if (!row) continue; // скрытая/неактивная анкета — не показываем в истории
      const lat = row.location ? Number(row.location.latitude) : null;
      const lng = row.location ? Number(row.location.longitude) : null;
      items.push({
        profileId: row.id,
        displayName: row.displayName,
        age: ageFromBirthDate(row.user.birthDate),
        cityName: row.cityName,
        distanceKm: myLat != null && myLng != null && lat != null && lng != null ? roundDistance(distanceKm(myLat, myLng, lat, lng)) : null,
        mainPhotoId: row.mainPhotoId,
        viewedAt: m.at,
        times: m.times,
      });
    }
    return { items, nextCursor, total };
  }
}

