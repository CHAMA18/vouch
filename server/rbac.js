// Server role and permission definitions. The client mirrors the borrower and
// lender permissions in src/lib/rbac.ts.

export const ROLES = ['borrower', 'lender', 'admin'];

export const ROLE_PERMISSIONS = {
  borrower: [
    'workspace.view',
    'request.create',
    'request.manage',
    'documents.manage',
    'profile.manage',
    'offer.accept',
    'closing.sign',
    'security.manage',
    'support.open',
  ],
  lender: [
    'workspace.view',
    'institution.view',
    'institution.manage',
    'market.view',
    'market.claim',
    'proposal.view',
    'offer.submit',
    'offer.withdraw',
    'closing.sign',
    'closing.fund',
    'security.manage',
    'support.open',
  ],
  admin: [
    'admin.access',
    'disputes.manage',
    'institutions.review',
    'users.manage',
    'privacy.manage',
    'alerts.test',
  ],
};

export function isRole(role) {
  return ROLES.includes(String(role || ''));
}

export function can(role, permission) {
  return Boolean(ROLE_PERMISSIONS[role]?.includes(permission));
}

// Prefix areas that only one role may enter. Admin auth routes stay public.
export const ROLE_AREAS = [
  { prefix: '/api/admin', role: 'admin', publicPaths: ['/api/admin/auth/login'] },
  { prefix: '/api/lender', role: 'lender', publicPaths: [] },
  { prefix: '/api/borrower', role: 'borrower', publicPaths: [] },
];

export function roleForArea(path) {
  const match = ROLE_AREAS.find((area) => path.startsWith(area.prefix));
  if (!match) return null;
  if (match.publicPaths.some((allowed) => path.startsWith(allowed))) return null;
  return match.role;
}
