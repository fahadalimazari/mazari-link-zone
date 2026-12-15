import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Eye, EyeOff, Lock, RefreshCw } from 'lucide-react';
import { motion } from 'motion/react';
import { apiFetch, setAdminAuthToken } from '../lib/api';
import type { AdminUser } from '../types';
import BrandLogo from './BrandLogo';

interface AdminLoginProps {
  onSuccess: (admin: AdminUser) => void;
  onBackPublic: () => void;
}

export default function AdminLogin({ onSuccess, onBackPublic }: AdminLoginProps) {
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [displayName, setDisplayName] = useState('Owner');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch('/api/admin/bootstrap-status')
      .then(async (res) => {
        if (!active || !res.ok) return;
        const data = (await res.json()) as { needsBootstrap?: boolean };
        if (data.needsBootstrap) {
          setNeedsBootstrap(true);
        }
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      const endpoint = needsBootstrap ? '/api/admin/bootstrap' : '/api/admin/login';
      const payload = needsBootstrap
        ? { email: email.trim(), password, displayName: displayName.trim() || 'Owner' }
        : { email: email.trim(), password };
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.authenticated) {
        setErrorMsg(data.error || 'Authentication failed.');
        return;
      }
      if (data.token) {
        setAdminAuthToken(data.token);
      }
      onSuccess(data.admin);
    } catch {
      setErrorMsg('Unable to reach authentication server.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden bg-gradient-to-br from-[#EAF0FB] via-[#F1F5FA] to-[#E9F2EE] text-slate-900 flex flex-col justify-between px-4 py-8 sm:px-6">
      <div className="mx-auto w-full max-w-md">
        <motion.button
          type="button"
          whileHover={{ x: -2 }}
          whileTap={{ scale: 0.98 }}
          onClick={onBackPublic}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 shadow-xs hover:border-blue-300 hover:text-blue-700 transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Mazari Link Zone
        </motion.button>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
        className="surface-card mx-auto w-full max-w-md rounded-2xl p-6 sm:p-8"
      >
        <div className="border-b border-slate-200 pb-5">
          <BrandLogo subtitle="Administration Console" />
          <h1 className="mt-4 text-xl font-bold text-slate-900">
            {needsBootstrap ? 'Initialize Super Admin Account' : 'Admin Sign In'}
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            {needsBootstrap
              ? 'Create the primary Super Admin credentials to secure this administration console.'
              : 'Authorized access only. Sign in with your Super Admin or Admin credentials.'}
          </p>
        </div>

        {errorMsg && (
          <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {needsBootstrap && (
            <div>
              <label htmlFor="admin-name" className="block text-xs font-semibold text-slate-700">
                Display Name
              </label>
              <input
                id="admin-name"
                type="text"
                required
                minLength={2}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Super Admin"
                className="mt-1.5 min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none transition-colors"
              />
            </div>
          )}

          <div>
            <label htmlFor="admin-email" className="block text-xs font-semibold text-slate-700">
              Admin Email
            </label>
            <input
              id="admin-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Enter admin email"
              className="mt-1.5 min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none transition-colors"
            />
          </div>

          <div>
            <label htmlFor="admin-password" className="block text-xs font-semibold text-slate-700">
              Password
            </label>
            <div className="relative mt-1.5">
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <motion.button
            type="submit"
            disabled={loading}
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.985 }}
            className="mt-2 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {loading ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" />
                Verifying...
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" />
                Sign In to Dashboard
              </>
            )}
          </motion.button>
        </form>
      </motion.div>

      <p className="text-center text-xs text-slate-500">
        Restricted access. Unauthorized login attempts are logged.
      </p>
    </div>
  );
}
