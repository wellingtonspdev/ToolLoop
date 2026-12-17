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
  @IsOptional()
  @IsIn(LOAN_STATUS_VALUES)
  status?: LoanStatus;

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
