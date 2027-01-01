import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Navigate, Outlet, Route, Routes } from 'react-router';
import { DealFormPage } from './features/deals/DealFormPage.tsx';
import { DealPage } from './features/deals/DealPage.tsx';
import { ExitPage } from './features/exits/ExitPage.tsx';
import { DealsPage } from './features/deals/DealsPage.tsx';
import { InvestorsPage } from './features/investors/InvestorsPage.tsx';
import { OnboardPage } from './features/portal/OnboardPage.tsx';
import { PortalHomePage } from './features/portal/PortalHomePage.tsx';
import { PortalPage } from './features/portal/PortalPage.tsx';
import { TreasuryPage } from './features/treasury/TreasuryPage.tsx';
import './index.css';
import { queryClient } from './lib/trpc.ts';

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-2 py-1.5 whitespace-nowrap sm:px-3 text-sm font-semibold ${isActive ? 'bg-white/15 text-white' : 'text-brand-soft hover:text-white'}`;

function Layout() {
  return (
    <>
      <header className="bg-brand-deep text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3 sm:gap-6 sm:px-6">
          <Link to="/" className="text-lg font-bold tracking-tight">Tranche</Link>
          <nav aria-label="Main" className="flex gap-1 max-sm:order-last max-sm:-mx-2 max-sm:w-full">
            <NavLink to="/deals" className={navClass}>Deals</NavLink>
            <NavLink to="/investors" className={navClass}>Investors</NavLink>
            <NavLink to="/treasury" className={navClass}>Treasury</NavLink>
          </nav>
          <nav aria-label="Investor side" className="ml-auto">
            <NavLink to="/invest" className={navClass}>Portal</NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6"><Outlet /></main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/deals" element={<DealsPage />} />
            <Route path="/deals/new" element={<DealFormPage />} />
            <Route path="/deals/:id" element={<DealPage />} />
            <Route path="/deals/:id/edit" element={<DealFormPage />} />
            <Route path="/deals/:id/exit" element={<ExitPage />} />
            <Route path="/treasury" element={<TreasuryPage />} />
            <Route path="/investors" element={<InvestorsPage />} />
            <Route path="/invest" element={<PortalHomePage />} />
            <Route path="/invest/new" element={<OnboardPage />} />
            <Route path="/invest/:id" element={<PortalPage />} />
            <Route path="*" element={<Navigate to="/deals" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
