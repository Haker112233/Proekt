import { IsBoolean, IsIn, IsOptional, IsString } from "class-validator";

export class ConsentDto {
  @IsBoolean()
  granted!: boolean;
}

export class StartCallDto {
  @IsIn(["AUDIO", "VIDEO"])
  type!: "AUDIO" | "VIDEO";
}

export class FinishCallDto {
  @IsIn(["REJECTED", "CANCELLED", "MISSED", "ENDED"])
  status!: "REJECTED" | "CANCELLED" | "MISSED" | "ENDED";

  @IsOptional()
  @IsString()
  reason?: string;
}
