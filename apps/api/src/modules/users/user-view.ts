import type { User } from '../database/entities/user.entity';
import type { BusinessTier } from '../business/business-access';

function resolveTier(
  input: BusinessTier | boolean | null | undefined,
): BusinessTier | null {
  if (input === true) return 'pro';
  if (input === 'pro' || input === 'lite') return input;
  return null;
}

export function userView(
  user: User,
  businessTier: BusinessTier | boolean | null = null,
) {
  const tier = resolveTier(businessTier);
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: user.avatarKey?.startsWith('/users/avatars/')
      ? user.avatarKey
      : null,
    ...(tier === 'pro' ? { isBusiness: true } : {}),
    ...(tier ? { businessTier: tier } : {}),
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
  };
}

export function publicUserView(
  user: User,
  businessTier: BusinessTier | boolean | null = null,
) {
  const tier = resolveTier(businessTier);
  return {
    id: user.id,
    displayName: user.displayName,
    avatarUrl: user.avatarKey?.startsWith('/users/avatars/')
      ? user.avatarKey
      : null,
    ...(tier === 'pro' ? { isBusiness: true } : {}),
    ...(tier ? { businessTier: tier } : {}),
  };
}
