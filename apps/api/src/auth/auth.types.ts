import type { UserRole } from '@toolloop/contracts';
import type { RequestWithContext } from '../common/request-id.middleware';

export interface AuthenticatedActor {
  id: string;
  role: UserRole;
}

export interface AuthenticatedRequest extends RequestWithContext {
  actor?: AuthenticatedActor;
}
