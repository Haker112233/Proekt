import { Global, Module } from '@nestjs/common';
import { SmsSender } from './sms-sender.interface';
import { DevLogSmsSender } from './dev-log.sms-sender';

/**
 * Выбор SMS-адаптера по SMS_PROVIDER.
 * Сейчас реализован только dev-log (Q1: production-провайдер не выбран и не оплачен).
 * Запрос несуществующего провайдера — ошибка на старте, а не тихая подмена.
 */
@Global()
@Module({
  providers: [
    DevLogSmsSender,
    {
      provide: 'SMS_SENDER',
      useFactory: (dev: DevLogSmsSender): SmsSender => {
        const provider = process.env.SMS_PROVIDER ?? 'dev-log';
        if (provider !== 'dev-log') {
          throw new Error(
            `SMS_PROVIDER=${provider} не поддерживается: production-провайдер не подключён (см. OPEN_QUESTIONS Q1). Разрешён только dev-log.`,
          );
        }
        return dev;
      },
      inject: [DevLogSmsSender],
    },
  ],
  exports: ['SMS_SENDER'],
})
export class SmsModule {}
