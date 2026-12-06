import { registerDecorator, ValidationOptions } from 'class-validator';
import { normalizeCity } from '../../../common/utils/profile.util';

/** Город: буквы/пробелы/дефисы, 2–100 символов, без «пустого» значения. */
export function IsCityName(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isCityName',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string') return false;
          const normalized = normalizeCity(value);
          return normalized.length >= 2 && normalized.length <= 100 && /^[a-zа-я0-9 .'-]+$/i.test(normalized);
        },
        defaultMessage(): string {
          return 'cityName должен содержать от 2 до 100 букв/цифр/пробелов/дефисов';
        },
      },
    });
  };
}

/** Код страны ISO-3166 alpha-2 (пригодится для гео-фильтров). */
export function IsIsoCountry(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isIsoCountry',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return typeof value === 'string' && /^[A-Z]{2}$/.test(value);
        },
        defaultMessage(): string {
          return 'countryCode должен быть ISO-3166 alpha-2';
        },
      },
    });
  };
}
