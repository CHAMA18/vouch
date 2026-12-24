import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { useAuth } from './context/AuthContext';
import { useTheme } from './context/ThemeContext';
import { canAccessPath, homePathFor } from './lib/rbac';
import type { Role } from './lib/types';

const Landing = lazy(() => import('./pages/Landing'));
const Auth = lazy(() => import('./pages/Auth'));
const Onboarding = lazy(() => import('./pages/Onboarding'));
const ProfileSettings = lazy(() => import('./pages/Onboarding').then((m) => ({ default: m.ProfileSettings })));
const NotFound = lazy(() => import('./pages/NotFound'));
const Legal = lazy(() => import('./pages/Legal'));
const Security = lazy(() => import('./pages/Security'));
const Support = lazy(() => import('./pages/Support'));
const ForgotPassword = lazy(() => import('./pages/Recovery').then((m) => ({ default: m.ForgotPassword })));
const ResetPassword = lazy(() => import('./pages/Recovery').then((m) => ({ default: m.ResetPassword })));
const VerifyEmail = lazy(() => import('./pages/Recovery').then((m) => ({ default: m.VerifyEmail })));
const BorrowerOverview = lazy(() => import('./pages/borrower/Overview'));
const Documents = lazy(() => import('./pages/borrower/Documents'));
const NewRequest = lazy(() => import('./pages/borrower/NewRequest'));
const BorrowerRequests = lazy(() => import('./pages/borrower/Requests'));
const BorrowerRequestDetail = lazy(() => import('./pages/borrower/RequestDetail'));
const MessagesPage = lazy(() => import('./pages/Messages'));
const LenderDashboard = lazy(() => import('./pages/lender/Dashboard'));
const LenderMarket = lazy(() => import('./pages/lender/Market'));
const LenderDealRoom = lazy(() => import('./pages/lender/DealRoom'));
const LenderProposals = lazy(() => import('./pages/lender/Proposals'));
const LenderVerification = lazy(() => import('./pages/lender/Verification'));
const LenderAccess = lazy(() => import('./pages/lender/Access'));
const LenderTeam = lazy(() => import('./pages/lender/Team'));

function FullPageLoader() {
  const { theme } = useTheme();
  return (
    <div className="theme-app flex min-h-screen flex-col items-center justify-center gap-3 bg-paper text-ink/45" data-theme={theme}>
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-ink/10 border-t-ink" />
      <p className="text-[12px] font-bold uppercase tracking-[0.12em]">Opening Vouch</p>
    </div>
  );
}

function RequireAuth({
  role,
  allowUnonboarded = false,
  children,
}: {
  role?: Role;
  allowUnonboarded?: boolean;
  children: ReactNode;
}) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageLoader />;
  if (!me) return <Navigate to="/auth" replace />;
  if ((role && me.user.role !== role) || !canAccessPath(me.user.role, location.pathname)) {
    return <Navigate to={homePathFor(me.user.role)} replace />;
  }
  if (me.user.role === 'borrower' && !allowUnonboarded && !me.profile?.onboarded) {
    return <Navigate to="/onboarding" replace />;
  }
  return <>{children}</>;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!window.location.hash) window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  return (
    <>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-full focus:bg-lime focus:px-4 focus:py-2.5 focus:text-[13px] focus:font-extrabold focus:text-ink">Skip to main content</a>
      <Outlet />
    </>
  );
}

export default function App() {
  return (
    <Suspense fallback={<FullPageLoader />}>
      <Routes>
        <Route element={<ScrollToTop />}>
          <Route path="/" element={<Landing />} />
          <Route path="/auth" element={<Auth />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/legal" element={<Legal />} />
          <Route path="/legal/:slug" element={<Legal />} />
          <Route
            path="/onboarding"
            element={
              <RequireAuth role="borrower" allowUnonboarded>
                <Onboarding />
              </RequireAuth>
            }
          />

          <Route
            path="/app"
            element={
              <RequireAuth role="borrower">
                <AppShell />
              </RequireAuth>
            }
          >
            <Route index element={<BorrowerOverview />} />
            <Route path="requests" element={<BorrowerRequests />} />
            <Route path="requests/new" element={<NewRequest />} />
            <Route path="requests/:id" element={<BorrowerRequestDetail />} />
            <Route path="documents" element={<Documents />} />
            <Route path="profile" element={<ProfileSettings />} />
            <Route path="security" element={<Security />} />
            <Route path="messages" element={<MessagesPage />} />
            <Route path="support" element={<Support />} />
            <Route path="support/disputes/:id" element={<Support />} />
          </Route>

          <Route
            path="/lender"
            element={
              <RequireAuth role="lender">
                <AppShell />
              </RequireAuth>
            }
          >
            <Route index element={<LenderDashboard />} />
            <Route path="access" element={<LenderAccess />} />
            <Route path="verification" element={<LenderVerification />} />
            <Route path="market" element={<LenderMarket />} />
            <Route path="requests/:id" element={<LenderDealRoom />} />
            <Route path="proposals" element={<LenderProposals />} />
            <Route path="team" element={<LenderTeam />} />
            <Route path="security" element={<Security />} />
            <Route path="messages" element={<MessagesPage />} />
            <Route path="support" element={<Support />} />
            <Route path="support/disputes/:id" element={<Support />} />
          </Route>

          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
