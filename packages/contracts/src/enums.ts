export const UserRole = {
  MEMBER: 'MEMBER',
  OPERATOR: 'OPERATOR',
} as const;

export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const LoanStatus = {
  RESERVED: 'RESERVED',
  CHECKED_OUT: 'CHECKED_OUT',
  RETURNED: 'RETURNED',
  CANCELED: 'CANCELED',
} as const;

export type LoanStatus = (typeof LoanStatus)[keyof typeof LoanStatus];

export const OutboxEventType = {
  LOAN_CHECKED_OUT: 'loan.checked_out',
  LOAN_RETURNED: 'loan.returned',
} as const;

export type OutboxEventType = (typeof OutboxEventType)[keyof typeof OutboxEventType];

export const OutboxStatus = {
  PENDING: 'PENDING',
  PROCESSING: 'PROCESSING',
  PROCESSED: 'PROCESSED',
  DEAD: 'DEAD',
} as const;

export type OutboxStatus = (typeof OutboxStatus)[keyof typeof OutboxStatus];
