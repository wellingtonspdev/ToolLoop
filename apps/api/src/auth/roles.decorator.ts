import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '@toolloop/contracts';

export const ROLES_KEY = 'toolloop:roles';

export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
