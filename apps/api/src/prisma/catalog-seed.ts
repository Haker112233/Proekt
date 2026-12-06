import { GoalCode, PrismaClient } from '@prisma/client';

/**
 * Справочники анкеты (интересы, цели). Без них в чистой БД нельзя сохранить интересы/цели:
 * `replaceInterests`/`replaceGoals` отклоняют неизвестные коды.
 *
 * Идемпотентно: upsert по `code`. Вызывается при старте API (AppModule → CatalogSeedService)
 * и вручную из `npm run seed:catalogs`.
 */
export const INTERESTS: Array<{ code: string; nameRu: string }> = [
  { code: 'SPORT', nameRu: 'Спорт и фитнес' },
  { code: 'TRAVEL', nameRu: 'Путешествия' },
  { code: 'MUSIC', nameRu: 'Музыка' },
  { code: 'MOVIES', nameRu: 'Кино и сериалы' },
  { code: 'BOOKS', nameRu: 'Книги' },
  { code: 'ART', nameRu: 'Искусство' },
  { code: 'COOKING', nameRu: 'Кулинария' },
  { code: 'PHOTO', nameRu: 'Фотография' },
  { code: 'DANCE', nameRu: 'Танцы' },
  { code: 'GAMES', nameRu: 'Игры' },
  { code: 'TECH', nameRu: 'Технологии' },
  { code: 'NATURE', nameRu: 'Природа и походы' },
  { code: 'PETS', nameRu: 'Питомцы' },
  { code: 'YOGA', nameRu: 'Йога и медитация' },
  { code: 'THEATRE', nameRu: 'Театр' },
  { code: 'VOLUNTEER', nameRu: 'Волонтёрство' },
];

// Коды строго из enum GoalCode схемы (иначе Prisma отклонит значение).
export const GOALS: Array<{ code: GoalCode; nameRu: string }> = [
  { code: 'SERIOUS_RELATIONSHIP', nameRu: 'Серьёзные отношения' },
  { code: 'FAMILY', nameRu: 'Семья' },
  { code: 'DATING', nameRu: 'Свидания' },
  { code: 'COMMUNICATION', nameRu: 'Общение' },
  { code: 'FRIENDSHIP', nameRu: 'Дружба' },
  { code: 'HOBBY_COMPANION', nameRu: 'Компаньон по хобби' },
];

export async function seedCatalogs(prisma: PrismaClient): Promise<{ interests: number; goals: number }> {
  let interests = 0;
  let goals = 0;
  for (const item of INTERESTS) {
    await prisma.interest.upsert({
      where: { code: item.code },
      create: { code: item.code, nameRu: item.nameRu, isActive: true },
      update: { nameRu: item.nameRu, isActive: true },
    });
    interests += 1;
  }
  for (const item of GOALS) {
    await prisma.goal.upsert({
      where: { code: item.code },
      create: { code: item.code, nameRu: item.nameRu, isActive: true },
      update: { nameRu: item.nameRu, isActive: true },
    });
    goals += 1;
  }
  return { interests, goals };
}
