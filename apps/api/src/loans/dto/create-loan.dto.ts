import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class CreateLoanDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Physical tool unit UUID to reserve',
    example: '20000000-0000-4000-8000-000000000001',
  })
  @IsUUID()
  toolId!: string;
}
