import { IsOptional, IsString, MaxLength } from 'class-validator';

export class LikeDto {
  @IsString()
  targetProfileId!: string;
}

export class LikeIdDto {
  @IsString()
  likeId!: string;
}

export class ListQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  cursor?: string;
}
