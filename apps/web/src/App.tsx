import { lazyPanel } from './utils/lazyPanel';
import { Suspense } from 'react';
import { BrowserRouter, Outlet, Route, Routes } from 'react-router-dom';
import { AuthEntranceShell } from './components/auth/AuthLayout';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { HomePage } from './pages/HomePage';

const AccountPage = lazyPanel(() =>
  import('./pages/AccountPage').then((m) => ({ default: m.AccountPage })),
);
const AdminPage = lazyPanel(() =>
  import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })),
);
const LoginPage = lazyPanel(() =>
  import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const SignupPage = lazyPanel(() =>
  import('./pages/SignupPage').then((m) => ({ default: m.SignupPage })),
);
const NotFoundPage = lazyPanel(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);

function RouteFallback() {
  return (
    <div className="container-shell py-10 text-center text-[14px] text-[var(--text-secondary)]">
      Loading…
    </div>
  );
}

function AuthEntranceRoute() {
  return (
    <AuthEntranceShell>
      <Suspense
        fallback={
          <div className="py-12 text-center text-[14px] text-[var(--text-secondary)]">
            Preparing stadium entrance…
          </div>
        }
      >
        <Outlet />
      </Suspense>
    </AuthEntranceShell>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route element={<AuthEntranceRoute />}>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignupPage />} />
              </Route>
              <Route
                path="/account"
                element={
                  <ProtectedRoute>
                    <AccountPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin"
                element={
                  <ProtectedRoute requiredRole="admin">
                    <AdminPage />
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
