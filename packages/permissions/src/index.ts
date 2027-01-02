export { defineRole, assertPermisoValido } from './define';
export { PermissionRegistrationError } from './errors';
export { PermissionEvaluator, evaluateRequirements, normalizeRequirements, nombresNativos, PREFIJO_ROL } from './evaluator';
export { createMemoryPermissionProvider, MemoryPermissionProvider } from './memory-provider';
export type { MemoryPermissionProviderConfig, RoleAssignment } from './memory-provider';
export { createPersistentPermissionProvider, PersistentPermissionProvider } from './persistent-provider';
export type { GrantsCache, PersistentPermissionProviderConfig } from './persistent-provider';
export { createPermissionManager, PermissionManager } from './manager';
export type { PermissionManagerConfig } from './manager';
export type {
  PermissionStore,
  RoleAssignmentInput,
  RoleSource,
  UserGrantInput,
  UserGrantKey,
} from './store';
export type {
  AuthorizationDecision,
  AuthorizationOutcome,
  AuthorizationRequest,
  Authorizer,
  PermissionGrant,
  PermissionProvider,
  PermissionQuery,
  PermissionRequirements,
  PermissionsInput,
  RoleDefinition,
} from './types';
