import { Injectable, Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AuditService } from "../../common/audit/audit.service";
import {
  ErrorCodes,
  badRequest,
  notFound,
} from "../../common/errors/app-error";
import {
  ageFromBirthDate,
  distanceKm,
  roundDistance,
} from "../../common/utils/profile.util";
import { PrismaService } from "../../prisma/prisma.service";

export type FavoritesSort =
  "added_desc" | "added_asc" | "name" | "age" | "activity";

export interface FavoriteCard {
  favoriteId: string;
  profileId: string;
  displayName: string;
  age: number | null;
  cityName: string | null;
  distanceKm: number | null;
  mainPhotoId: string | null;
  isVerified: boolean;
  isOnline: boolean;
  addedAt: Date;
}

/**
 * Избранное. Правила ТЗ:
 * - добавление в избранное НЕ отправляет уведомление владельцу и НЕ ставит лайк;
 * - сетка 2×2 (на клиенте), сервер отдаёт данные страницами;
 * - поиск по имени/городу и сортировка (дата добавления, имя, возраст, активность).
 */
@Injectable()
export class FavoritesService {
  private readonly logger = new Logger(FavoritesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async myProfile(userId: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      include: { location: true },
    });
    if (!profile)
      throw badRequest("Сначала заполните анкету", ErrorCodes.VALIDATION);
    return profile;
  }

  async add(
    userId: string,
    targetProfileId: string,
  ): Promise<{ favoriteId: string; alreadyExists: boolean }> {
    const me = await this.myProfile(userId);
    if (me.id === targetProfileId)
      throw badRequest(
        "Нельзя добавить в избранное себя",
        ErrorCodes.VALIDATION,
      );
    const target = await this.prisma.profile.findUnique({
      where: { id: targetProfileId },
      include: { user: { select: { status: true } } },
    });
    if (!target || target.user.status !== "ACTIVE") throw notFound("Анкета");
    const blocked = await this.prisma.block.findFirst({
      where: {
        OR: [
          { blockerProfileId: me.id, blockedProfileId: targetProfileId },
          { blockerProfileId: targetProfileId, blockedProfileId: me.id },
        ],
      },
    });
    if (blocked) throw notFound("Анкета");

    try {
      const fav = await this.prisma.favorite.create({
        data: { profileId: me.id, favoriteProfileId: targetProfileId },
      });
      await this.audit.log({
        actorType: "USER",
        actorId: userId,
        action: "favorite.added",
        targetType: "profile",
        targetId: targetProfileId,
      });
      // ВАЖНО: уведомление владельцу НЕ отправляется — это требование ТЗ (проверено e2e).
      return { favoriteId: fav.id, alreadyExists: false };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const existing = await this.prisma.favorite.findUniqueOrThrow({
          where: {
            profileId_favoriteProfileId: {
              profileId: me.id,
              favoriteProfileId: targetProfileId,
            },
          },
        });
        return { favoriteId: existing.id, alreadyExists: true };
      }
      throw error;
    }
  }

  async remove(
    userId: string,
    targetProfileId: string,
  ): Promise<{ removed: boolean }> {
    const me = await this.myProfile(userId);
    const res = await this.prisma.favorite.deleteMany({
      where: { profileId: me.id, favoriteProfileId: targetProfileId },
    });
    if (res.count === 0) throw notFound("Избранное");
    return { removed: true };
  }

  async removeById(
    userId: string,
    favoriteId: string,
  ): Promise<{ removed: boolean }> {
    const me = await this.myProfile(userId);
    const res = await this.prisma.favorite.deleteMany({
      where: { id: favoriteId, profileId: me.id },
    });
    if (res.count === 0) throw notFound("Избранное");
    return { removed: true };
  }

  /** Список с поиском и сортировкой (порядок применяется на сервере). */
  async list(
    userId: string,
    options: {
      query?: string;
      sort?: FavoritesSort;
      cursor?: string;
      limit?: number;
    },
  ): Promise<{
    items: FavoriteCard[];
    nextCursor: string | null;
    total: number;
    sort: FavoritesSort;
  }> {
    const me = await this.myProfile(userId);
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
    const sort: FavoritesSort = options.sort ?? "added_desc";

    const where: Prisma.FavoriteWhereInput = {
      profileId: me.id,
      ...(options.query
        ? {
            favorite: {
              OR: [
                {
                  displayName: {
                    contains: options.query.trim(),
                    mode: "insensitive",
                  },
                },
                {
                  cityName: {
                    contains: options.query.trim(),
                    mode: "insensitive",
                  },
                },
              ],
            },
          }
        : {}),
    };

    const orderBy: Prisma.FavoriteOrderByWithRelationInput[] =
      sort === "added_asc"
        ? [{ createdAt: "asc" }, { id: "asc" }]
        : sort === "name"
          ? [{ favorite: { displayName: "asc" } }, { id: "asc" }]
          : sort === "age"
            ? [{ favorite: { user: { birthDate: "desc" } } }, { id: "asc" }]
            : sort === "activity"
              ? [{ favorite: { lastActiveAt: "desc" } }, { id: "asc" }]
              : [{ createdAt: "desc" }, { id: "desc" }];

    const rows = await this.prisma.favorite.findMany({
      where,
      orderBy,
      ...(options.cursor ? { skip: 1, cursor: { id: options.cursor } } : {}),
      take: limit + 1,
      include: {
        favorite: {
          include: {
            user: { select: { birthDate: true, status: true } },
            location: true,
          },
        },
      },
    });
    const total = await this.prisma.favorite.count({ where });
    const page = rows.slice(0, limit);
    const myLat = me.location ? Number(me.location.latitude) : null;
    const myLng = me.location ? Number(me.location.longitude) : null;

    const items: FavoriteCard[] = page.map((r) => {
      const lat = r.favorite.location
        ? Number(r.favorite.location.latitude)
        : null;
      const lng = r.favorite.location
        ? Number(r.favorite.location.longitude)
        : null;
      return {
        favoriteId: r.id,
        profileId: r.favoriteProfileId,
        displayName: r.favorite.displayName,
        age: ageFromBirthDate(r.favorite.user.birthDate),
        cityName: r.favorite.cityName,
        distanceKm:
          myLat != null && myLng != null && lat != null && lng != null
            ? roundDistance(distanceKm(myLat, myLng, lat, lng))
            : null,
        mainPhotoId: r.favorite.mainPhotoId,
        isVerified: r.favorite.isVerified,
        isOnline: r.favorite.lastActiveAt.getTime() >= Date.now() - 10 * 60_000,
        addedAt: r.createdAt,
      };
    });
    return {
      items,
      nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
      total,
      sort,
    };
  }
}
