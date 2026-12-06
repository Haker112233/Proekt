import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class AddFavoriteDto {
  @IsString()
  targetProfileId!: string;
}

export class FavoriteListQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  query?: string;

  @IsOptional()
  @IsIn(['added_desc', 'added_asc', 'name', 'age', 'activity'])
  sort?: 'added_desc' | 'added_asc' | 'name' | 'age' | 'activity';

  @IsOptional()
  @IsString()
  cursor?: string;
}
