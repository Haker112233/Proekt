import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class SendMessageDto {
  @IsIn(['TEXT', 'VOICE', 'VIDEO_CIRCLE', 'PHOTO', 'VIDEO'])
  type!: 'TEXT' | 'VOICE' | 'VIDEO_CIRCLE' | 'PHOTO' | 'VIDEO';

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  text?: string;

  /** Ключ offline queue: повторная отправка с тем же ключом не создаёт дубль. */
  @IsString()
  @MaxLength(100)
  clientMessageId!: string;

  @IsOptional()
  @IsString()
  replyToId?: string;

  @IsOptional()
  @IsString()
  durationSec?: string;

  @IsOptional()
  @IsString()
  viewOnce?: string;
}

export class EditMessageDto {
  @IsString()
  @MaxLength(4000)
  text!: string;
}

export class DeleteMessageDto {
  @IsIn(['me', 'everyone'])
  scope!: 'me' | 'everyone';
}

export class VisibilityDto {
  @IsBoolean()
  visible!: boolean;
}
