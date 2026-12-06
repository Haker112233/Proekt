import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class ChatsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  query?: string;

  @IsOptional()
  @IsString()
  pinned?: string;
}

export class PinDto {
  @IsBoolean()
  pinned!: boolean;
}

export class MuteDto {
  @IsBoolean()
  muted!: boolean;
}

export class MarkReadDto {
  @IsOptional()
  @IsString()
  messageId?: string;
}
