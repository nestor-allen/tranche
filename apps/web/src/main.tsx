import { QueryClientProvider, useMutation } from '@tanstack/react-query';
import { type ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Navigate, Outlet, Route, Routes } from 'react-router';
import { Pending } from './components/ui.tsx';
import { RegisterPage, SetPasswordPage, SignInPage } from './features/auth/AuthPages.tsx';
import { CompliancePage } from './features/compliance/CompliancePage.tsx';
import { FilingPage } from './features/compliance/FilingPage.tsx';
import { DealFormPage } from './features/deals/DealFormPage.tsx';
import { DealPage } from './features/deals/DealPage.tsx';
import { ExitPage } from './features/exits/ExitPage.tsx';
import { DealsPage } from './features/deals/DealsPage.tsx';
import { InvestorsPage } from './features/investors/InvestorsPage.tsx';
import { PortalPage } from './features/portal/PortalPage.tsx';
import { HoldingPage } from './features/portfolio/HoldingPage.tsx';
import { PortfolioPage } from './features/portfolio/PortfolioPage.tsx';
import { ReportPage } from './features/portfolio/ReportPage.tsx';
import { TreasuryPage } from './features/treasury/TreasuryPage.tsx';
import './index.css';
import { restart, useSession } from './lib/session.ts';
import { queryClient, trpc } from './lib/trpc.ts';

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-2 py-1.5 whitespace-nowrap sm:px-3 text-sm font-semibold ${isActive ? 'bg-white/15 text-white' : 'text-brand-soft hover:text-white'}`;

function Layout({ nav, email }: { nav?: ReactNode; email?: string }) {
  const signOut = useMutation(trpc.auth.signOut.mutationOptions({ onSuccess: restart }));
  return (
    <>
      <header className="bg-brand-deep text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3 sm:gap-6 sm:px-6">
          <Link to="/" className="text-lg font-bold tracking-tight">Tranche</Link>
          {nav && <nav aria-label="Main" className="flex flex-wrap gap-1 max-sm:order-last max-sm:-mx-2 max-sm:w-full">{nav}</nav>}
          {email && (
            <div className="ml-auto flex min-w-0 items-center gap-3 text-sm">
              <span className="truncate text-brand-soft max-sm:max-w-40">{email}</span>
              <button type="button" disabled={signOut.isPending} onClick={() => signOut.mutate()} className="font-semibold whitespace-nowrap hover:underline">Sign out</button>
            </div>
          )}
        </div>
      </header>
      {import.meta.env['VITE_PUBLIC_DEMO'] && (
        <p className="bg-warn-wash px-4 py-2 text-center text-sm text-warn">
          Live demo with made-up data. Change anything: this copy is yours alone and is deleted soon after you leave. Please don’t enter real details.{' '}
          <a href="https://github.com/nestor-allen/tranche" className="font-semibold underline">See the code</a>
        </p>
      )}
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6"><Outlet /></main>
    </>
  );
}

const ADMIN_NAV = (
  <>
    <NavLink to="/deals" className={navClass}>Deals</NavLink>
    <NavLink to="/investors" className={navClass}>Investors</NavLink>
    <NavLink to="/treasury" className={navClass}>Treasury</NavLink>
    <NavLink to="/portfolio" className={navClass}>Portfolio</NavLink>
    <NavLink to="/compliance" className={navClass}>Compliance</NavLink>
  </>
);

/** Shows each role its own screens. This is for convenience; the API enforces the roles. */
function App() {
  const session = useSession();
  if (!session.data) return <Pending error={session.error} />;
  const { user } = session.data;
  if (!user) {
    return (
      <Routes>
        <Route element={<Layout />}>
          <Route path="/sign-in" element={<SignInPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/set-password" element={<SetPasswordPage />} />
          <Route path="*" element={<Navigate to="/sign-in" replace />} />
        </Route>
      </Routes>
    );
  }
  if (user.role === 'INVESTOR') {
    return (
      <Routes>
        <Route element={<Layout email={user.email} />}>
          <Route path="/" element={<PortalPage />} />
          <Route path="/set-password" element={<SetPasswordPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    );
  }
  return (
    <Routes>
      <Route element={<Layout nav={ADMIN_NAV} email={user.email} />}>
        <Route path="/deals" element={<DealsPage />} />
        <Route path="/deals/new" element={<DealFormPage />} />
        <Route path="/deals/:id" element={<DealPage />} />
        <Route path="/deals/:id/edit" element={<DealFormPage />} />
        <Route path="/deals/:id/exit" element={<ExitPage />} />
        <Route path="/portfolio" element={<PortfolioPage />} />
        <Route path="/portfolio/reports/:periodEnd" element={<ReportPage />} />
        <Route path="/portfolio/:id" element={<HoldingPage />} />
        <Route path="/compliance" element={<CompliancePage />} />
        <Route path="/compliance/:id" element={<FilingPage />} />
        <Route path="/treasury" element={<TreasuryPage />} />
        <Route path="/investors" element={<InvestorsPage />} />
        <Route path="/set-password" element={<SetPasswordPage />} />
        <Route path="*" element={<Navigate to="/deals" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter><App /></BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
