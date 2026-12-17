import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { LoanStatus } from '@toolloop/contracts';

const LOAN_STATUS_VALUES = Object.values(LoanStatus);

function parseStrictIntQuery({ value }: { value: unknown }): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    return Number(value);
  }
  return value;
}

export class ListLoansQueryDto {
  @ApiPropertyOptional({ enum: LOAN_STATUS_VALUES })
  @IsOptional()
  @IsIn(LOAN_STATUS_VALUES)
  status?: LoanStatus;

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
