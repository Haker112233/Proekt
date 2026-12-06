import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';

const BCRYPT_ROUNDS = 12;

/**
 * Хеширование паролей bcrypt (cost 12).
 * Пароль не логируется и не сохраняется в открытом виде ни в одном слое.
 */
@Injectable()
export class PasswordService {
  async hash(password: string): Promise<string> {
    return bcrypt.hash(password, BCRYPT_ROUNDS);
  }

  async verify(password: string, hash: string): Promise<boolean> {
    try {
      return await bcrypt.compare(password, hash);
    } catch {
      return false;
    }
  }

  /** Простая политика: длина ≥ 8 (проверяется и DTO). */
  validatePolicy(password: string): boolean {
    return password.length >= 8 && password.length <= 128;
  }
}
