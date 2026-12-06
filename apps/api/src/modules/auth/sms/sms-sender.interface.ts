/**
 * Адаптер отправки SMS-кодов.
 * production-провайдер НЕ выбран (Q1 в docs/architecture/OPEN_QUESTIONS.md);
 * dev-адаптер пишет код только в лог консоли разработчика и помечен как dev-only.
 */
export interface SmsSender {
  readonly kind: string;
  readonly isDevOnly: boolean;
  send(phoneE164: string, text: string): Promise<{ providerRequestId: string | null }>;
}
