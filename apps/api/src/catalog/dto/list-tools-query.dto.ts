import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

function parseStrictBooleanQuery({ value }: { value: unknown }): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (value === 'true' || value === true) {
    return true;
  }
  if (value === 'false' || value === false) {
    return false;
  }
  return value;
}

function parseStrictIntQuery({ value }: { value: unknown }): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    return Number(value);
  }
  return value;
}

export class ListToolsQueryDto {
  @IsOptional()
  @Transform(parseStrictBooleanQuery)
  @IsBoolean()
  available?: boolean;

  @IsOptional()
  @Transform(parseStrictIntQuery)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @IsOptional()
  @IsString()
  cursor?: string;
}
