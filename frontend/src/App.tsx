import { lazy, Suspense } from "react";
import { Link, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { useStartPath } from "./lib/prefs";
import { Loading } from "./components/ui";
import Layout from "./components/Layout";

// Every screen is its own chunk, so the landing page does not download charts and the graph library
// and signed-in pages do not download the landing page.
const Landing = lazy(() => import("./features/landing/Landing"));
const AuthPage = lazy(() => import("./features/auth/AuthPage"));
const VerifyEmail = lazy(() => import("./features/auth/VerifyEmail"));
const ForgotPassword = lazy(() =>
  import("./features/auth/PasswordPages").then((m) => ({ default: m.ForgotPassword })),
);
const ResetPassword = lazy(() =>
  import("./features/auth/PasswordPages").then((m) => ({ default: m.ResetPassword })),
);
const Home = lazy(() => import("./features/home/Home"));
const Account = lazy(() => import("./features/account/Account"));
const Projects = lazy(() => import("./features/projects/Projects"));
const Overview = lazy(() => import("./features/dashboard/Overview"));
const Explorer = lazy(() => import("./features/attack-paths/Explorer"));
const Reports = lazy(() => import("./features/reports/Reports"));
const Assistant = lazy(() => import("./features/assistant/Assistant"));
const Remediation = lazy(() => import("./features/remediation/Remediation"));
const FindingsPage = lazy(() =>
  import("./features/tables/Tables").then((m) => ({ default: m.FindingsPage })),
);
const ResourcesPage = lazy(() =>
  import("./features/tables/Tables").then((m) => ({ default: m.ResourcesPage })),
);
const Connections = lazy(() => import("./features/connections/Connections"));
const AuditLogs = lazy(() => import("./features/settings/AuditLogs"));

function Protected() {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Loading label="Checking session" />;
  // Remember where the person was going so sign-in can send them back there.
  return user ? (
    <Layout>
      <Suspense fallback={<Loading />}>
        <Outlet />
      </Suspense>
    </Layout>
  ) : (
    <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />
  );
}
function Root() {
  const { user, loading } = useAuth();
  const start = useStartPath();
  return loading ? (
    <Loading label="Loading" />
  ) : user ? (
    <Navigate to={start} replace />
  ) : (
    <Landing />
  );
}
function NotFound() {
  const { user } = useAuth();
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-3 bg-bg p-6 text-center">
      <h1 className="text-3xl font-semibold">Page not found</h1>
      <p className="text-muted">That page does not exist or has moved.</p>
      <Link
        to={user ? "/home" : "/"}
        className="inline-flex h-9 items-center rounded-md bg-brand px-4 font-semibold text-on-brand hover:bg-brand-2"
      >
        {user ? "Go to Home" : "Go to the start page"}
      </Link>
    </div>
  );
}

export default function App() {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/" element={<Root />} />
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/register" element={<AuthPage mode="register" />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route element={<Protected />}>
          <Route path="/home" element={<Home />} />
          <Route path="/account" element={<Account />} />
          <Route path="/projects" element={<Projects />} />
          <Route path="/p/:projectId/overview" element={<Overview />} />
          <Route path="/p/:projectId/attack-paths" element={<Explorer />} />
          <Route path="/p/:projectId/findings" element={<FindingsPage />} />
          <Route path="/p/:projectId/resources" element={<ResourcesPage />} />
          <Route path="/p/:projectId/reports" element={<Reports />} />
          <Route path="/p/:projectId/remediation" element={<Remediation />} />
          <Route path="/p/:projectId/assistant" element={<Assistant />} />
          <Route path="/p/:projectId/connections" element={<Connections />} />
          <Route path="/p/:projectId/audit-logs" element={<AuditLogs />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
