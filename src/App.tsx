import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import AdminDashboard from './components/AdminDashboard';
import AdminLogin from './components/AdminLogin';
import PublicPortal from './components/PublicPortal';
import { apiFetch } from './lib/api';
import type { AdminUser } from './types';

function isAdminPath(pathname: string) {
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/superadmin' ||
    pathname.startsWith('/superadmin/')
  );
}

export default function App() {
  const [routeIsAdmin, setRouteIsAdmin] = useState(() => isAdminPath(window.location.pathname));
  const [adminUser, setAdminUser] = useState<AdminUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(false);

  useEffect(() => {
    const onPopState = () => {
      setRouteIsAdmin(isAdminPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!routeIsAdmin) return;
    let active = true;
    setCheckingAuth(true);
    apiFetch('/api/admin/me')
      .then(async (res) => {
        if (!active) return;
        if (res.ok) {
          const data = await res.json();
          const admin = (data.admin || null) as AdminUser | null;
          setAdminUser(admin);
        } else {
          setAdminUser(null);
        }
      })
      .catch(() => {
        if (active) setAdminUser(null);
      })
      .finally(() => {
        if (active) setCheckingAuth(false);
      });

    return () => {
      active = false;
    };
  }, [routeIsAdmin]);

  const navigateTo = (path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRouteIsAdmin(isAdminPath(path));
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait">
        {routeIsAdmin ? (
          checkingAuth ? (
            <motion.div
              key="admin-loading"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex min-h-screen items-center justify-center bg-[#F1F5FA] text-slate-600"
            >
              <div className="flex items-center gap-2.5 text-sm font-medium">
                <RefreshCw className="h-4 w-4 animate-spin text-blue-600" />
                <span>Verifying owner session...</span>
              </div>
            </motion.div>
          ) : !adminUser ? (
            <motion.div
              key="admin-login"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              <AdminLogin
                onSuccess={(user) => setAdminUser(user)}
                onBackPublic={() => navigateTo('/')}
              />
            </motion.div>
          ) : (
            <motion.div
              key="admin-dashboard"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              <AdminDashboard
                admin={adminUser}
                onAdminUpdated={(updated) => setAdminUser(updated)}
                onLogout={() => setAdminUser(null)}
                onBackPublic={() => navigateTo('/')}
              />
            </motion.div>
          )
        ) : (
          <motion.div
            key="public-portal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <PublicPortal />
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
