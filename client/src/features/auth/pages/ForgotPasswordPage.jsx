import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, ArrowLeft, CheckCircle2, Mail } from 'lucide-react';
import { Button, Input } from '../../../components/ui/index.js';
import { AuthCardLayout } from '../components/AuthCardLayout.jsx';
import { useForgotPasswordMutation } from '../api/useAuth.js';

const forgotSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, { error: 'Enter your username or email address' }),
});

export default function ForgotPasswordPage() {
  const mutation = useForgotPasswordMutation();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(forgotSchema),
    defaultValues: { identifier: '' },
  });

  const onSubmit = async (values) => {
    try {
      await mutation.mutateAsync(values);
    } catch {
      // Displayed below.
    }
  };

  return (
    <AuthCardLayout
      title="Forgot password"
      subtitle="Enter your username or email to receive a password reset link."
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
      {mutation.isSuccess ? (
        <div
          role="status"
          className="space-y-4 rounded-input border border-success/35 bg-success/8 p-4 text-sm text-text"
        >
          <div className="flex items-start gap-2.5">
            <CheckCircle2
              className="mt-0.5 h-5 w-5 shrink-0 text-success"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="font-semibold">Check your email</p>
              <p className="text-muted">
                {mutation.data?.message ||
                  'If a matching active account has an email on file, a password reset link has been sent.'}
              </p>
            </div>
          </div>
          <p className="text-xs text-muted">
            Students without an email address can ask the institute administrator to reset their password.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {mutation.isError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-input border border-danger/40 bg-danger/8 px-3.5 py-2.5 text-sm text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{mutation.error?.message || 'Could not process request.'}</span>
            </div>
          )}

          <Input
            label="Username or email"
            placeholder="e.g. aarav or parent@example.com"
            leftIcon={Mail}
            required
            error={errors.identifier?.message}
            {...register('identifier')}
          />

          <Button
            type="submit"
            size="lg"
            loading={mutation.isPending}
            className="w-full"
          >
            Send reset link
          </Button>
        </form>
      )}
    </AuthCardLayout>
  );
}
