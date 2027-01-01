import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { getSafeInternalPath } from '../../../lib/safeRedirect.js';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Eye, EyeOff, Lock, LogIn, User, AlertCircle } from 'lucide-react';
import { Button, Input } from '../../../components/ui/index.js';
import { AuthCardLayout } from '../components/AuthCardLayout.jsx';
import { useLoginMutation } from '../api/useAuth.js';
import { useAuth } from '../api/AuthContext.jsx';
import { getRoleHomePath } from '../api/authStorage.js';

const loginFormSchema = z.object({
  username: z.string().trim().min(1, { error: 'Enter your username' }),
  password: z.string().min(1, { error: 'Enter your password' }),
});

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { setSession, sessionExpired, dismissSessionExpired } = useAuth();
  const loginMutation = useLoginMutation();
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(loginFormSchema),
    defaultValues: { username: '', password: '' },
  });

  const onSubmit = async (values) => {
    dismissSessionExpired();
    try {
      const data = await loginMutation.mutateAsync(values);
      setSession({ token: data.token, user: data.user });
      if (data.user.mustChangePassword) {
        navigate('/change-password', { replace: true });
      } else {
        // ID card #7: return path after login may ONLY be a safe internal path!
        const safeNext =
          getSafeInternalPath(searchParams.get('next')) ||
          getSafeInternalPath(location.state?.from);
        navigate(safeNext || getRoleHomePath(data.user.role), { replace: true });
      }
    } catch {
      // Handled via loginMutation.error display below.
    }
  };

  return (
    <AuthCardLayout
      title="Sign in to LearnNest"
      subtitle="Use the username and password provided by your institute."
      footer={
        <div className="space-y-2">
          <Link
            to="/forgot-password"
            className="font-medium text-primary hover:underline block"
          >
            Forgot your password?
          </Link>
          <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-muted">
            <Link to="/inquiry" className="hover:text-text hover:underline">
              General Inquiry
            </Link>
            <span>·</span>
            <Link to="/admission" className="hover:text-text hover:underline">
              Online Admission
            </Link>
          </div>
        </div>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {sessionExpired && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-input border border-accent/40 bg-accent/10 px-3.5 py-2.5 text-sm text-text"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <span>Your session expired. Please sign in again.</span>
          </div>
        )}

        {loginMutation.isError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-input border border-danger/40 bg-danger/8 px-3.5 py-2.5 text-sm text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{loginMutation.error?.message || 'Unable to sign in.'}</span>
          </div>
        )}

        <Input
          label="Username"
          autoComplete="username"
          placeholder="e.g. admin"
          leftIcon={User}
          required
          error={errors.username?.message}
          {...register('username')}
        />

        <Input
          label="Password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="current-password"
          placeholder="Enter your password"
          leftIcon={Lock}
          required
          error={errors.password?.message}
          rightElement={
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="rounded p-1.5 text-muted hover:text-text cursor-pointer"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          }
          {...register('password')}
        />

        <Button
          type="submit"
          size="lg"
          leftIcon={LogIn}
          loading={loginMutation.isPending}
          className="w-full mt-2"
        >
          Sign in
        </Button>
      </form>
    </AuthCardLayout>
  );
}
