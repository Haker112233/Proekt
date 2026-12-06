import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
const interests = [
  ['sport','Спорт'],['travel','Путешествия'],['music','Музыка'],['cinema','Кино'],['books','Книги'],
  ['cooking','Кулинария'],['art','Искусство'],['gaming','Игры'],['fitness','Фитнес'],['photography','Фотография'],
  ['nature','Природа'],['tech','Технологии'],['dance','Танцы'],['animals','Животные'],['theatre','Театр'],
] as const;
const goals = [
  ['SERIOUS_RELATIONSHIP','Серьёзные отношения'],['FAMILY','Семья'],['DATING','Свидания'],
  ['COMMUNICATION','Общение'],['FRIENDSHIP','Дружба'],['HOBBY_COMPANION','Компания для хобби'],
] as const;
async function main() {
  for (const [code, nameRu] of interests) {
    await prisma.interest.upsert({ where: { code }, create: { code, nameRu }, update: { nameRu } });
  }
  for (const [code, nameRu] of goals) {
    await prisma.goal.upsert({ where: { code: code as never }, create: { code: code as never, nameRu }, update: { nameRu } });
  }
  console.log('seeded', interests.length, 'interests,', goals.length, 'goals');
}
main().finally(() => prisma.$disconnect());
