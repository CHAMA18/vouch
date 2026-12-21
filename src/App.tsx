import { useEffect, type ReactNode } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { useAuth } from './context/AuthContext';
import { useTheme } from './context/ThemeContext';
import type { Role } from './lib/types';
import Landing from './pages/Landing';
import Auth from './pages/Auth';
import Onboarding, { ProfileSettings } from './pages/Onboarding';
import NotFound from './pages/NotFound';
import BorrowerOverview from './pages/borrower/Overview';
import Documents from './pages/borrower/Documents';
import NewRequest from './pages/borrower/NewRequest';
import BorrowerRequestDetail from './pages/borrower/RequestDetail';
import LenderDashboard from './pages/lender/Dashboard';
import LenderMarket from './pages/lender/Market';
import LenderDealRoom from './pages/lender/DealRoom';
import LenderProposals from './pages/lender/Proposals';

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
  if (loading) return <FullPageLoader />;
  if (!me) return <Navigate to="/auth" replace />;
  if (role && me.user.role !== role) {
    return <Navigate to={me.user.role === 'lender' ? '/lender' : '/app'} replace />;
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
  return <Outlet />;
}

export default function App() {
  return (
    <Routes>
      <Route element={<ScrollToTop />}>
        <Route path="/" element={<Landing />} />
        <Route path="/auth" element={<Auth />} />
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
          <Route path="requests/new" element={<NewRequest />} />
          <Route path="requests/:id" element={<BorrowerRequestDetail />} />
          <Route path="documents" element={<Documents />} />
          <Route path="profile" element={<ProfileSettings />} />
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
          <Route path="market" element={<LenderMarket />} />
          <Route path="requests/:id" element={<LenderDealRoom />} />
          <Route path="proposals" element={<LenderProposals />} />
        </Route>

        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
