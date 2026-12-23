import { Link } from 'react-router-dom';
import {
  ArrowUpRight, BadgeCheck, Check, Eye, KeyRound, LockKeyhole, Minus, ShieldCheck, UserCheck,
} from 'lucide-react';
import { Badge, PageLoader } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import {
  PERMISSION_DEFINITIONS, PERMISSION_GROUPS, ROLE_DEFINITIONS, can, permissionsFor,
  type Permission,
} from '../../lib/rbac';

const ALL_PERMISSIONS = Object.keys(PERMISSION_DEFINITIONS) as Permission[];

const ENFORCEMENT = [
  {
    icon: ShieldCheck,
    title: 'Server-side check',
    body: 'Every API route checks your role and its permission. If either is missing, the API answers 403 and the action does not run.',
  },
  {
    icon: KeyRound,
    title: 'Role area guard',
    body: 'The /api/lender area accepts lenders only. The /api/borrower and /api/admin areas stay closed to every other role.',
  },
  {
    icon: Eye,
    title: 'Data scope',
    body: 'Your access stops at your own institution: open requests, your proposals, your verification file and documents only while eligible.',
  },
  {
    icon: UserCheck,
    title: 'Interface guard',
    body: 'The sidebar, pages and buttons hide what your role cannot use. The interface follows the same permission list as the API.',
  },
];

function RoleCell({ allowed, highlight }: { allowed: boolean; highlight: boolean }) {
  return (
    <td className={`px-4 py-3 text-center ${highlight ? 'bg-lime-soft/25' : ''}`}>
      {allowed ? (
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-green-soft text-green-soft-fg" aria-label="Allowed">
          <Check size={12} strokeWidth={3} />
        </span>
      ) : (
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-ink/[0.04] text-ink/25" aria-label="Not allowed">
          <Minus size={12} />
        </span>
      )}
    </td>
  );
}

export default function LenderAccess() {
  const { me } = useAuth();
  if (!me) return <PageLoader label="Loading role access" />;

  const role = me.user.role;
  const roleDef = ROLE_DEFINITIONS[role];
  const RoleIcon = roleDef.icon;
  const granted = permissionsFor(role);
  const grantedSet = new Set(granted);
  const denied = ALL_PERMISSIONS.filter((id) => !grantedSet.has(id));
  const institution = me.institution;

  const verification = institution?.suspended
    ? { label: 'Institution suspended', tone: 'danger' as const }
    : institution?.verified
      ? { label: 'Verified institution', tone: 'green' as const }
      : { label: 'Verification pending', tone: 'neutral' as const };

  return (
    <div>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><KeyRound size={13} /> Access control</p>
          <h1 className="mt-2.5 text-[34px] font-extrabold leading-[1.02] tracking-[-0.05em] sm:text-[42px]">
            Your role, <span className="display text-[1.1em] font-normal italic tracking-[-0.02em]">clearly defined.</span>
          </h1>
          <p className="mt-3 max-w-2xl text-[14px] font-medium leading-relaxed text-ink/50">
            Vouch uses role-based access control (RBAC). Your role sets the pages you see and the actions you can take. The API checks the same permissions on the server, so access does not depend on the screen alone.
          </p>
        </div>
        <Link to="/lender/verification" className="btn btn-white btn-sm shrink-0 self-start sm:self-auto">
          Review verification <ArrowUpRight size={14} />
        </Link>
      </div>

      <section className="grain theme-night relative mt-7 overflow-hidden rounded-[10px] bg-ink p-5 text-cream shadow-lift sm:p-7">
        <div className="bg-grid-dark absolute inset-0 opacity-30" aria-hidden="true" />
        <div className="absolute -right-16 -top-20 h-56 w-56 rounded-full bg-lime/[0.16] blur-[80px]" aria-hidden="true" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-lime text-ink"><RoleIcon size={22} /></span>
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-lime">Role-based access control</p>
              <h2 className="mt-1 text-[24px] font-extrabold leading-tight tracking-[-0.035em]">{roleDef.label} role</h2>
              <p className="mt-1.5 max-w-lg text-[12.5px] font-medium leading-relaxed text-cream/50">{roleDef.tagline}</p>
              <div className="mt-3.5 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.055] px-2.5 py-1 text-[10.5px] font-bold text-cream/70">
                  <span className="h-1.5 w-1.5 rounded-full bg-lime" /> {roleDef.workspace}
                </span>
                {institution && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.055] px-2.5 py-1 text-[10.5px] font-bold text-cream/70">
                    <BadgeCheck size={12} className="text-lime" /> {institution.name}
                  </span>
                )}
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-extrabold uppercase tracking-[0.09em] ${
                  verification.tone === 'danger' ? 'bg-danger-soft text-danger-soft-fg' : verification.tone === 'green' ? 'bg-lime text-ink' : 'bg-white/10 text-cream/70'
                }`}>
                  <span className="h-1.5 w-1.5 rounded-full bg-current" /> {verification.label}
                </span>
                <span className="font-mono text-[10px] tracking-[0.05em] text-cream/35">role: {role}</span>
              </div>
            </div>
          </div>
          <div className="grid shrink-0 grid-cols-2 gap-3">
            <div className="rounded-[10px] border border-white/10 bg-white/[0.055] px-4 py-3.5">
              <p className="num text-[30px] font-extrabold leading-none tracking-[-0.05em] text-lime">{granted.length}</p>
              <p className="mt-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-cream/40">Permissions granted</p>
            </div>
            <div className="rounded-[10px] border border-white/10 bg-white/[0.055] px-4 py-3.5">
              <p className="num text-[30px] font-extrabold leading-none tracking-[-0.05em] text-cream">{denied.length}</p>
              <p className="mt-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-cream/40">Not in this role</p>
            </div>
          </div>
        </div>
      </section>

      <div className="mt-8 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow text-ink/40">Granted permissions</p>
          <h2 className="mt-1.5 text-[24px] font-extrabold tracking-[-0.035em]">What your role can do.</h2>
        </div>
        <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-ink/35">{granted.length} of {ALL_PERMISSIONS.length} permissions</p>
      </div>

      {PERMISSION_GROUPS.map((group) => {
        const items = granted.map((id) => PERMISSION_DEFINITIONS[id]).filter((item) => item.group === group.id);
        if (!items.length) return null;
        return (
          <div key={group.id} className="mt-5">
            <p className="eyebrow px-1 text-ink/35">{group.label}</p>
            <div className="mt-2.5 grid gap-3 md:grid-cols-2">
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.id} className="card flex items-start gap-3.5 p-4 sm:p-5">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime"><Icon size={17} /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[13px] font-extrabold tracking-[-0.015em]">{item.label}</p>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-green-soft px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.08em] text-green-soft-fg">
                          <Check size={10} strokeWidth={3} /> Allowed
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11.5px] font-medium leading-relaxed text-ink/50">{item.description}</p>
                      <p className="mt-2 font-mono text-[9.5px] tracking-[0.04em] text-ink/30">{item.id}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      <div className="mt-7 grid items-start gap-4 lg:grid-cols-2">
        <section className="card p-5 sm:p-6">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><LockKeyhole size={13} /> Not in your role</p>
          <h2 className="mt-1.5 text-[19px] font-extrabold tracking-[-0.03em]">Actions kept out of reach.</h2>
          <p className="mt-1.5 text-[12px] font-medium leading-relaxed text-ink/50">
            These actions belong to other roles. They stay hidden from your sidebar, and the API refuses them if called directly.
          </p>
          <ul className="mt-4 space-y-2">
            {denied.map((id) => {
              const item = PERMISSION_DEFINITIONS[id];
              return (
                <li key={id} className="flex items-start gap-3 rounded-[6px] border border-ink/[0.07] bg-white/55 px-3.5 py-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] bg-ink/[0.05] text-ink/35"><LockKeyhole size={13} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-extrabold tracking-[-0.01em] text-ink/70">{item.label}</p>
                    <p className="mt-0.5 text-[11px] font-medium leading-relaxed text-ink/40">{item.description}</p>
                  </div>
                  <span className="mt-0.5 shrink-0 rounded-full bg-ink/[0.05] px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.08em] text-ink/40">Not granted</span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card p-5 sm:p-6">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><ShieldCheck size={13} /> Enforcement</p>
          <h2 className="mt-1.5 text-[19px] font-extrabold tracking-[-0.03em]">How access is protected.</h2>
          <p className="mt-1.5 text-[12px] font-medium leading-relaxed text-ink/50">
            RBAC runs at every layer. A hidden button is never the only control.
          </p>
          <div className="mt-4 space-y-2.5">
            {ENFORCEMENT.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="flex items-start gap-3.5 rounded-[6px] border border-ink/[0.07] bg-white/55 px-3.5 py-3.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[5px] bg-lime text-ink"><Icon size={15} /></span>
                  <div>
                    <p className="text-[12.5px] font-extrabold tracking-[-0.01em]">{item.title}</p>
                    <p className="mt-0.5 text-[11.5px] font-medium leading-relaxed text-ink/50">{item.body}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <section className="card mt-4 overflow-hidden">
        <div className="flex flex-wrap items-end justify-between gap-3 p-5 sm:p-6">
          <div>
            <p className="eyebrow text-ink/40">Role comparison</p>
            <h2 className="mt-1.5 text-[21px] font-extrabold tracking-[-0.03em]">Borrower and Lender access.</h2>
            <p className="mt-1.5 max-w-2xl text-[12px] font-medium leading-relaxed text-ink/50">
              Both roles share workspace, security, support and closing signature access. Each role keeps its own marketplace actions.
            </p>
          </div>
          <Badge tone="outline">Your role: {roleDef.label}</Badge>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-left">
            <thead>
              <tr className="border-y border-ink/[0.08] bg-white/55 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink/40">
                <th className="px-5 py-3.5 sm:px-6">Capability</th>
                <th className={`px-4 py-3.5 text-center ${role === 'borrower' ? 'bg-lime-soft/25 text-ink/70' : ''}`}>Borrower</th>
                <th className={`px-4 py-3.5 text-center ${role === 'lender' ? 'bg-lime-soft/25 text-ink/70' : ''}`}>Lender</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/[0.06]">
              {PERMISSION_GROUPS.flatMap((group) => {
                const items = ALL_PERMISSIONS.map((id) => PERMISSION_DEFINITIONS[id]).filter((item) => item.group === group.id);
                return [
                  <tr key={`group-${group.id}`} className="bg-white/45">
                    <td colSpan={3} className="px-5 py-2.5 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink/40 sm:px-6">{group.label}</td>
                  </tr>,
                  ...items.map((item) => (
                    <tr key={item.id} className="bg-cream/60 align-middle">
                      <td className="px-5 py-3 sm:px-6">
                        <p className="text-[12.5px] font-extrabold tracking-[-0.01em]">{item.label}</p>
                        <p className="mt-0.5 font-mono text-[9.5px] tracking-[0.04em] text-ink/30">{item.id}</p>
                      </td>
                      <RoleCell allowed={can('borrower', item.id)} highlight={role === 'borrower'} />
                      <RoleCell allowed={can('lender', item.id)} highlight={role === 'lender'} />
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-col gap-2 border-t border-ink/[0.07] bg-white/40 px-5 py-3.5 text-[10.5px] font-semibold text-ink/40 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>The highlighted column is your current role. The sidebar and the API use this same list.</span>
          <span className="shrink-0 font-extrabold uppercase tracking-[0.08em] text-ink/30">Admin tools run in a separate console</span>
        </div>
      </section>

      <div className="mt-6 flex flex-col gap-3 rounded-[10px] border border-ink/[0.07] bg-white/40 px-5 py-4 text-[12px] font-medium leading-relaxed text-ink/50 sm:flex-row sm:items-center sm:justify-between">
        <span className="flex items-start gap-2.5">
          <KeyRound size={15} className="mt-0.5 shrink-0 text-moss" />
          Need a different level of access? Lender accounts stay tied to one institution. Contact Vouch support and we will review it.
        </span>
        <Link to="/lender/support" className="btn btn-white btn-sm shrink-0 self-start sm:self-auto">Contact support <ArrowUpRight size={14} /></Link>
      </div>
    </div>
  );
}
