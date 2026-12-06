import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";

export class SendIntroDto {
  @IsString()
  targetProfileId!: string;

  @IsIn(["TEXT", "VOICE", "VIDEO_CIRCLE"])
  type!: "TEXT" | "VOICE" | "VIDEO_CIRCLE";

  @IsOptional()
  @IsString()
  @MaxLength(500)
  text?: string;

  /** Ключ идемпотентности от клиента: повтор с тем же ключом не создаёт дубль. */
  @IsString()
  @MaxLength(100)
  idempotencyKey!: string;

  @IsOptional()
  @IsString()
  durationSec?: string;
}
