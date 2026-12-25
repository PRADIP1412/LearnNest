import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, Lock } from 'lucide-react';
import { Button, Input } from '../../../components/ui/index.js';
import { AuthCardLayout } from '../components/AuthCardLayout.jsx';
import { useResetPasswordMutation } from '../api/useAuth.js';

const resetSchema = z
  .object({
    newPassword: z
      .string()
      .min(8, { error: 'Password must be at least 8 characters' })
      .max(128, { error: 'Password must be at most 128 characters' }),
    confirmPassword: z.string().min(1, { error: 'Confirm your new password' }),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get('token') || '').trim();
  const mutation = useResetPasswordMutation();
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(resetSchema),
    defaultValues: { newPassword: '', confirmPassword: '' },
  });

  const onSubmit = async (values) => {
    try {
      await mutation.mutateAsync({
        token,
        newPassword: values.newPassword,
      });
    } catch {
      // Displayed below.
    }
  };

  return (
    <AuthCardLayout
      title="Reset password"
      subtitle="Choose a strong new password of at least 8 characters."
      footer={
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to sign in
        </Link>
      }
    >
      {!token ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-input border border-danger/40 bg-danger/8 p-4 text-sm text-danger"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Invalid reset link</p>
            <p className="mt-0.5">
              This link is missing its reset token. Request a new password reset link.
            </p>
          </div>
        </div>
      ) : mutation.isSuccess ? (
        <div className="space-y-4">
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-input border border-success/35 bg-success/8 p-4 text-sm text-text"
          >
            <CheckCircle2
              className="mt-0.5 h-5 w-5 shrink-0 text-success"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold">Password updated</p>
              <p className="mt-0.5 text-muted">
                All older sessions have been signed out. You can sign in now with your new password.
              </p>
            </div>
          </div>
          <Link to="/login" className="block">
            <Button size="lg" className="w-full">
              Go to sign in
            </Button>
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {mutation.isError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-input border border-danger/40 bg-danger/8 px-3.5 py-2.5 text-sm text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{mutation.error?.message || 'Could not reset password.'}</span>
            </div>
          )}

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
            {...register('newPassword')}
          />

          <Input
            label="Confirm new password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder="Re-enter your new password"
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
      )}
    </AuthCardLayout>
  );
}
