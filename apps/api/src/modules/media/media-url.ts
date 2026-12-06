/** Абсолютные URL медиа не хардкодим: путь API стабилен, хост определяет клиент. */
export function publicMediaUrl(kind: 'photo' | 'video', id: string): string {
  return `/api/v1/media/${kind}/${id}`;
}
