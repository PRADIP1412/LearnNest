import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, Eye, EyeOff, Lock, LogOut, ShieldCheck } from 'lucide-react';
import { Button, Input, useToast } from '../../../components/ui/index.js';
import { AuthCardLayout } from '../components/AuthCardLayout.jsx';
import { useChangePasswordMutation } from '../api/useAuth.js';
import { useAuth } from '../api/AuthContext.jsx';
import { getRoleHomePath } from '../api/authStorage.js';

const changeSchema = z
  .object({
    currentPassword: z.string().min(1, { error: 'Enter your current password' }),
    newPassword: z
      .string()
      .min(8, { error: 'New password must be at least 8 characters' })
      .max(128, { error: 'Password must be at most 128 characters' }),
    confirmPassword: z.string().min(1, { error: 'Confirm your new password' }),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: 'New password must be different from your current password',
    path: ['newPassword'],
  });

export default function ChangePasswordPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user, setSession, logout } = useAuth();
  const mutation = useChangePasswordMutation();
  const [showPassword, setShowPassword] = useState(false);

  const isForced = Boolean(user?.mustChangePassword);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(changeSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const onSubmit = async (values) => {
    try {
      const data = await mutation.mutateAsync({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      setSession({ token: data.token, user: data.user });
      toast({
        tone: 'success',
        title: 'Password changed',
        message: 'Older sessions were signed out for your security.',
      });
      navigate(getRoleHomePath(data.user.role), { replace: true });
    } catch (err) {
      if (err?.fields?.currentPassword) {
        setError('currentPassword', { message: err.fields.currentPassword });
      }
      if (err?.fields?.newPassword) {
        setError('newPassword', { message: err.fields.newPassword });
      }
    }
  };

  return (
    <AuthCardLayout
      title={isForced ? 'Set your new password' : 'Change password'}
      subtitle={
        isForced
          ? 'For security, you must replace your temporary password before opening your dashboard.'
          : 'Changing your password will sign out all other active devices.'
      }
      footer={
        <div className="flex flex-wrap items-center justify-center gap-4">
          {!isForced && (
            <Link
              to="/profile"
              className="font-medium text-primary hover:underline"
            >
              Back to profile
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              logout();
              navigate('/login', { replace: true });
            }}
            className="inline-flex items-center gap-1.5 font-medium text-muted hover:text-danger cursor-pointer"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {isForced && (
          <div className="flex items-start gap-2.5 rounded-input border border-accent/35 bg-accent/10 px-3.5 py-2.5 text-sm text-text">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <span>Signed in as <strong>{user?.username}</strong>.</span>
          </div>
        )}

        {mutation.isError && !mutation.error?.fields && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-input border border-danger/40 bg-danger/8 px-3.5 py-2.5 text-sm text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{mutation.error?.message || 'Could not update password.'}</span>
          </div>
        )}

        <Input
          label="Current password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="current-password"
          leftIcon={Lock}
          required
          error={errors.currentPassword?.message}
          {...register('currentPassword')}
        />

        <Input
          label="New password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          placeholder="At least 8 characters"
          leftIcon={Lock}
          required
          error={errors.newPassword?.message}
          rightElement={
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide passwords' : 'Show passwords'}
              className="rounded p-1.5 text-muted hover:text-text cursor-pointer"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          }
          {...register('newPassword')}
        />

        <Input
          label="Confirm new password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          leftIcon={Lock}
          required
          error={errors.confirmPassword?.message}
          {...register('confirmPassword')}
        />

        <Button
          type="submit"
          size="lg"
          loading={mutation.isPending}
          className="w-full"
        >
          Update password
        </Button>
      </form>
    </AuthCardLayout>
  );
}
