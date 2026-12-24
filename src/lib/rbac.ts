import {
  BadgeCheck, Banknote, Building2, ClipboardList, FileText, Gavel, Handshake, KeyRound, Landmark, LayoutDashboard,
  LifeBuoy, MessageSquare, PenLine, Plus, ReceiptText, Send, ShieldCheck, Timer, Undo2, Users,
} from 'lucide-react';
import type { Role } from './types';

// One source of truth for roles, permissions, menus and route access.
// The server mirrors these roles and permissions in server/rbac.js.

export type Permission =
  | 'workspace.view'
  | 'request.create'
  | 'request.manage'
  | 'documents.manage'
  | 'profile.manage'
  | 'offer.accept'
  | 'institution.view'
  | 'institution.manage'
  | 'market.view'
  | 'market.claim'
  | 'proposal.view'
  | 'offer.submit'
  | 'offer.withdraw'
  | 'closing.sign'
  | 'closing.fund'
  | 'security.manage'
  | 'support.open';

export type PermissionGroupId = 'workspace' | 'requests' | 'verification' | 'deal-flow' | 'account';

export const PERMISSION_GROUPS: { id: PermissionGroupId; label: string }[] = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'requests', label: 'Requests & Proof' },
  { id: 'verification', label: 'Verification' },
  { id: 'deal-flow', label: 'Deal Flow' },
  { id: 'account', label: 'Account' },
];

export interface PermissionDefinition {
  id: Permission;
  label: string;
  description: string;
  group: PermissionGroupId;
  icon: typeof LayoutDashboard;
}

export const PERMISSION_DEFINITIONS: Record<Permission, PermissionDefinition> = {
  'workspace.view': {
    id: 'workspace.view',
    label: 'Open your workspace',
    description: 'Open the role overview and see live summary data for your account.',
    group: 'workspace',
    icon: LayoutDashboard,
  },
  'request.create': {
    id: 'request.create',
    label: 'Publish requests',
    description: 'Create and publish a loan request with proof documents from the vault.',
    group: 'requests',
    icon: Plus,
  },
  'request.manage': {
    id: 'request.manage',
    label: 'Manage requests',
    description: 'Track every request you made and withdraw an open request.',
    group: 'requests',
    icon: ClipboardList,
  },
  'documents.manage': {
    id: 'documents.manage',
    label: 'Manage the document vault',
    description: 'Upload, scan, share and request deletion of your vault documents.',
    group: 'requests',
    icon: FileText,
  },
  'profile.manage': {
    id: 'profile.manage',
    label: 'Edit your income profile',
    description: 'Update the borrower profile used for affordability checks.',
    group: 'requests',
    icon: Users,
  },
  'offer.accept': {
    id: 'offer.accept',
    label: 'Accept and negotiate offers',
    description: 'Compare proposals, ask for better terms and accept one binding offer.',
    group: 'requests',
    icon: Handshake,
  },
  'institution.view': {
    id: 'institution.view',
    label: 'View verification',
    description: 'See institution details, requirements, contact persons and review status.',
    group: 'verification',
    icon: Building2,
  },
  'institution.manage': {
    id: 'institution.manage',
    label: 'Manage verification',
    description: 'Edit business identity, upload verification files and manage contact persons.',
    group: 'verification',
    icon: BadgeCheck,
  },
  'market.view': {
    id: 'market.view',
    label: 'Browse the Deal Market',
    description: 'See every open borrower request and open the deal room.',
    group: 'deal-flow',
    icon: Gavel,
  },
  'market.claim': {
    id: 'market.claim',
    label: 'Claim a first look',
    description: 'Unlock borrower documents and bid first for 15 minutes on an open request.',
    group: 'deal-flow',
    icon: Timer,
  },
  'proposal.view': {
    id: 'proposal.view',
    label: 'View your proposals',
    description: 'Track live, won and closed proposals for your institution.',
    group: 'deal-flow',
    icon: ReceiptText,
  },
  'offer.submit': {
    id: 'offer.submit',
    label: 'Submit proposals',
    description: 'Submit or update one live proposal per request and answer borrower negotiations.',
    group: 'deal-flow',
    icon: Send,
  },
  'offer.withdraw': {
    id: 'offer.withdraw',
    label: 'Withdraw proposals',
    description: 'Take a live proposal off the table while the request stays open.',
    group: 'deal-flow',
    icon: Undo2,
  },
  'closing.sign': {
    id: 'closing.sign',
    label: 'Sign closing records',
    description: 'Sign the closing checklist as the borrower or the winning lender.',
    group: 'deal-flow',
    icon: PenLine,
  },
  'closing.fund': {
    id: 'closing.fund',
    label: 'Upload proof of funding',
    description: 'Upload proof of funding as the winning lender to finish closing.',
    group: 'deal-flow',
    icon: Banknote,
  },
  'security.manage': {
    id: 'security.manage',
    label: 'Security & privacy',
    description: 'Manage password, two-factor codes, sessions and privacy requests.',
    group: 'account',
    icon: ShieldCheck,
  },
  'support.open': {
    id: 'support.open',
    label: 'Help & disputes',
    description: 'Open disputes and follow support conversations linked to a request or proposal.',
    group: 'account',
    icon: LifeBuoy,
  },
};

export interface RoleDefinition {
  id: Role;
  label: string;
  workspace: string;
  tagline: string;
  icon: typeof Users;
  home: string;
}

export const ROLE_DEFINITIONS: Record<Role, RoleDefinition> = {
  borrower: {
    id: 'borrower',
    label: 'Borrower',
    workspace: 'Borrower Workspace',
    tagline: 'Publish one request, compare live offers, and accept the best one.',
    icon: Users,
    home: '/app',
  },
  lender: {
    id: 'lender',
    label: 'Lender',
    workspace: 'Lender Workspace',
    tagline: 'Claim first looks, bid on live requests, and close funded deals.',
    icon: Landmark,
    home: '/lender',
  },
};

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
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
};

export function can(role: Role | string | null | undefined, permission: Permission): boolean {
  if (!role || !(role in ROLE_PERMISSIONS)) return false;
  return ROLE_PERMISSIONS[role as Role].includes(permission);
}

export function permissionsFor(role: Role | string | null | undefined): Permission[] {
  if (!role || !(role in ROLE_PERMISSIONS)) return [];
  return [...ROLE_PERMISSIONS[role as Role]];
}

export interface NavItemDef {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  permission: Permission;
  end?: boolean;
}

export interface NavSection {
  id: string;
  label: string;
  items: NavItemDef[];
}

const ROLE_NAV: Record<Role, NavSection[]> = {
  borrower: [
    {
      id: 'workspace',
      label: 'Workspace',
      items: [
        { to: '/app', label: 'Overview', icon: LayoutDashboard, permission: 'workspace.view', end: true },
        { to: '/app/requests', label: 'My Requests', icon: ClipboardList, permission: 'request.manage', end: true },
        { to: '/app/requests/new', label: 'New Request', icon: Plus, permission: 'request.create' },
      ],
    },
    {
      id: 'messages',
      label: 'Messages',
      items: [
        { to: '/app/messages', label: 'Messages', icon: MessageSquare, permission: 'support.open', end: true },
      ],
    },
    {
      id: 'proof',
      label: 'Proof & Profile',
      items: [
        { to: '/app/documents', label: 'Documents', icon: FileText, permission: 'documents.manage' },
        { to: '/app/profile', label: 'Income Profile', icon: Users, permission: 'profile.manage' },
      ],
    },
    {
      id: 'account',
      label: 'Account',
      items: [
        { to: '/app/security', label: 'Security & Privacy', icon: ShieldCheck, permission: 'security.manage' },
        { to: '/app/support', label: 'Help & Disputes', icon: LifeBuoy, permission: 'support.open' },
      ],
    },
  ],
  lender: [
    {
      id: 'workspace',
      label: 'Workspace',
      items: [
        { to: '/lender', label: 'Overview', icon: LayoutDashboard, permission: 'workspace.view', end: true },
        { to: '/lender/verification', label: 'Verification', icon: BadgeCheck, permission: 'institution.view' },
      ],
    },
    {
      id: 'deal-flow',
      label: 'Deal Flow',
      items: [
        { to: '/lender/market', label: 'Deal Market', icon: Gavel, permission: 'market.view' },
        { to: '/lender/proposals', label: 'My Proposals', icon: ReceiptText, permission: 'proposal.view' },
        { to: '/lender/team', label: 'Team & Rules', icon: Users, permission: 'workspace.view' },
      ],
    },
    {
      id: 'messages',
      label: 'Messages',
      items: [
        { to: '/lender/messages', label: 'Messages', icon: MessageSquare, permission: 'support.open', end: true },
      ],
    },
    {
      id: 'account',
      label: 'Account',
      items: [
        { to: '/lender/access', label: 'Role & Access', icon: KeyRound, permission: 'workspace.view' },
        { to: '/lender/security', label: 'Security & Privacy', icon: ShieldCheck, permission: 'security.manage' },
        { to: '/lender/support', label: 'Help & Disputes', icon: LifeBuoy, permission: 'support.open' },
      ],
    },
  ],
};

// Only sections and items allowed by the role's permissions are returned.
export function navForRole(role: Role): NavSection[] {
  return (ROLE_NAV[role] || []).map((section) => ({
    ...section,
    items: section.items.filter((item) => can(role, item.permission)),
  })).filter((section) => section.items.length > 0);
}

interface RouteRule {
  pattern: RegExp;
  role: Role;
  permission: Permission;
}

const ROUTE_RULES: RouteRule[] = [
  { pattern: /^\/app\/?$/, role: 'borrower', permission: 'workspace.view' },
  { pattern: /^\/app\/requests\/?$/, role: 'borrower', permission: 'request.manage' },
  { pattern: /^\/app\/requests\/new\/?$/, role: 'borrower', permission: 'request.create' },
  { pattern: /^\/app\/requests\/[^/]+\/?$/, role: 'borrower', permission: 'request.manage' },
  { pattern: /^\/app\/documents\/?$/, role: 'borrower', permission: 'documents.manage' },
  { pattern: /^\/app\/profile\/?$/, role: 'borrower', permission: 'profile.manage' },
  { pattern: /^\/app\/security\/?$/, role: 'borrower', permission: 'security.manage' },
  { pattern: /^\/app\/messages\/?$/, role: 'borrower', permission: 'support.open' },
  { pattern: /^\/app\/support(?:\/.*)?$/, role: 'borrower', permission: 'support.open' },
  { pattern: /^\/lender\/?$/, role: 'lender', permission: 'workspace.view' },
  { pattern: /^\/lender\/access\/?$/, role: 'lender', permission: 'workspace.view' },
  { pattern: /^\/lender\/verification\/?$/, role: 'lender', permission: 'institution.view' },
  { pattern: /^\/lender\/market\/?$/, role: 'lender', permission: 'market.view' },
  { pattern: /^\/lender\/requests\/[^/]+\/?$/, role: 'lender', permission: 'market.view' },
  { pattern: /^\/lender\/proposals\/?$/, role: 'lender', permission: 'proposal.view' },
  { pattern: /^\/lender\/security\/?$/, role: 'lender', permission: 'security.manage' },
  { pattern: /^\/lender\/messages\/?$/, role: 'lender', permission: 'support.open' },
  { pattern: /^\/lender\/support(?:\/.*)?$/, role: 'lender', permission: 'support.open' },
];

// Unknown paths (public pages, onboarding, not found) are left to the router.
export function canAccessPath(role: Role, pathname: string): boolean {
  const rule = ROUTE_RULES.find((entry) => entry.pattern.test(pathname));
  if (!rule) return true;
  return rule.role === role && can(role, rule.permission);
}

export function homePathFor(role: Role): string {
  return ROLE_DEFINITIONS[role]?.home || '/app';
}
