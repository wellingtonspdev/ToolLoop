import { ApiPropertyOptional } from '@nestjs/swagger';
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
  @ApiPropertyOptional({ description: 'Filter by live availability derived from active loans' })
  @IsOptional()
  @Transform(parseStrictBooleanQuery)
  @IsBoolean()
  available?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Transform(parseStrictIntQuery)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({ description: 'Opaque Base64URL keyset pagination cursor' })
  @IsOptional()
  @IsString()
  cursor?: string;
}
