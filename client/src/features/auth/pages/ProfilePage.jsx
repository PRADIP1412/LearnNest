import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Camera,
  KeyRound,
  LogOut,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../api/AuthContext.jsx';
import {
  uploadAvatarSigned,
  useLogoutAllMutation,
  useUpdateMeMutation,
} from '../api/useAuth.js';

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const profileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, { error: 'Name must be at least 2 characters' })
    .max(100, { error: 'Name must be at most 100 characters' }),
  email: z
    .union([z.literal(''), z.email({ error: 'Enter a valid email address' })])
    .optional(),
  phone: z.string().trim().max(20, { error: 'Phone number is too long' }).optional(),
  emailNotifs: z.boolean(),
  inAppNotifs: z.boolean(),
  catAnnouncements: z.boolean(),
  catClasses: z.boolean(),
  catAttendance: z.boolean(),
  catStudy: z.boolean(),
  catTests: z.boolean(),
  catFees: z.boolean(),
  catDoubts: z.boolean(),
  catChat: z.boolean(),
});

export default function ProfilePage() {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);
  const { toast } = useToast();
  const { user, isInitializing, meError, refetchMe, logout } = useAuth();
  const updateMutation = useUpdateMeMutation();
  const logoutAllMutation = useLogoutAllMutation();

  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState('');
  const [logoutAllOpen, setLogoutAllOpen] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      name: '',
      email: '',
      phone: '',
      emailNotifs: true,
      inAppNotifs: true,
      catAnnouncements: true,
      catClasses: true,
      catAttendance: true,
      catStudy: true,
      catTests: true,
      catFees: true,
      catDoubts: true,
      catChat: true,
    },
  });

  useEffect(() => {
    if (user) {
      const cats = user.notificationPrefs?.categories || {};
      reset({
        name: user.name || '',
        email: user.email || '',
        phone: user.phone || '',
        emailNotifs: user.notificationPrefs?.email ?? true,
        inAppNotifs: user.notificationPrefs?.inApp ?? true,
        catAnnouncements: cats.announcements ?? true,
        catClasses: cats.classes ?? true,
        catAttendance: cats.attendance ?? true,
        catStudy: cats.study ?? true,
        catTests: cats.tests ?? true,
        catFees: cats.fees ?? true,
        catDoubts: cats.doubts ?? true,
        catChat: cats.chat ?? true,
      });
    }
  }, [user, reset]);

  if (isInitializing) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-56 rounded-card" />
      </div>
    );
  }

  if (meError || !user) {
    return (
      <ErrorState
        title="Could not load profile"
        message={meError?.message || 'Please try again.'}
        onRetry={() => refetchMe()}
      />
    );
  }

  const onSaveProfile = async (values) => {
    try {
      await updateMutation.mutateAsync({
        name: values.name,
        email: values.email || '',
        phone: values.phone || '',
        notificationPrefs: {
          email: values.emailNotifs,
          inApp: values.inAppNotifs,
          categories: {
            announcements: values.catAnnouncements,
            classes: values.catClasses,
            attendance: values.catAttendance,
            study: values.catStudy,
            tests: values.catTests,
            fees: values.catFees,
            doubts: values.catDoubts,
            chat: values.catChat,
          },
        },
      });
      toast({
        tone: 'success',
        title: 'Profile updated',
        message: 'Your changes have been saved.',
      });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Update failed',
        message: err?.message || 'Could not save profile changes.',
      });
    }
  };

  const handleAvatarSelected = async (e) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;

    setAvatarError('');
    if (!ALLOWED_TYPES.includes(file.type)) {
      setAvatarError('Choose a JPG, PNG, or WebP image.');
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setAvatarError('Image must be 2 MB or smaller.');
      return;
    }

    setUploadingAvatar(true);
    try {
      const uploaded = await uploadAvatarSigned(file);
      await updateMutation.mutateAsync({ avatar: uploaded });
      toast({
        tone: 'success',
        title: 'Photo updated',
        message: 'Your new profile photo has been verified and saved.',
      });
    } catch (err) {
      setAvatarError(err?.message || 'Could not upload profile photo.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setAvatarError('');
    setUploadingAvatar(true);
    try {
      await updateMutation.mutateAsync({ avatar: null });
      toast({
        tone: 'info',
        title: 'Photo removed',
        message: 'Your profile photo has been removed.',
      });
    } catch (err) {
      setAvatarError(err?.message || 'Could not remove photo.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleConfirmLogoutAll = async () => {
    try {
      await logoutAllMutation.mutateAsync();
      setLogoutAllOpen(false);
      logout();
      toast({
        tone: 'info',
        title: 'Signed out everywhere',
        message: 'All active sessions have been invalidated.',
      });
      navigate('/login', { replace: true });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Action failed',
        message: err?.message || 'Could not sign out from all devices.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Profile & Security"
        description="Manage your contact details, profile photo, notifications, and active sessions."
        badge={
          <Badge variant="primary">
            {user.role.charAt(0).toUpperCase() + user.role.slice(1)}
          </Badge>
        }
      />

      {user.mustChangePassword && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-accent/40 bg-accent/10 px-4 py-3 text-sm text-text"
        >
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
            <span>You must change your temporary password before accessing the dashboard.</span>
          </div>
          <Link
            to="/change-password"
            className="inline-flex h-8 items-center justify-center rounded-input border border-border bg-accent px-3 text-sm font-medium text-on-primary transition-opacity hover:opacity-90 whitespace-nowrap"
          >
            Change password
          </Link>
        </div>
      )}

      {/* Photo card */}
      <Card title="Profile Photo" description="JPG, PNG, or WebP · Max 2 MB.">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <Avatar
            name={user.name}
            src={user.avatar?.url}
            size="lg"
            className="h-16 w-16 text-xl"
          />
          <div className="flex-1 space-y-2">
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={Camera}
                loading={uploadingAvatar}
                disabled={user.mustChangePassword}
                onClick={() => fileInputRef.current?.click()}
              >
                {user.avatar?.url ? 'Change photo' : 'Upload photo'}
              </Button>
              {user.avatar?.url && (
                <Button
                  variant="ghost"
                  size="sm"
                  leftIcon={Trash2}
                  disabled={uploadingAvatar}
                  onClick={handleRemoveAvatar}
                  className="text-danger hover:bg-danger/10"
                >
                  Remove
                </Button>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={handleAvatarSelected}
              />
            </div>
            {user.mustChangePassword && (
              <p className="text-xs text-muted">
                Change your temporary password first to enable photo uploads.
              </p>
            )}
            {avatarError && (
              <p role="alert" className="text-xs font-medium text-danger">
                {avatarError}
              </p>
            )}
          </div>
        </div>
      </Card>

      {/* Profile form */}
      <Card title="Account Details" description={`Username: ${user.username}`}>
        <form onSubmit={handleSubmit(onSaveProfile)} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Full name"
              required
              error={errors.name?.message}
              {...register('name')}
            />
            <Input
              label="Username"
              value={user.username}
              disabled
              hint="Usernames cannot be changed."
            />
            <Input
              label="Email address"
              type="email"
              placeholder="name@example.com"
              error={errors.email?.message}
              hint="Used for password reset links and email alerts."
              {...register('email')}
            />
            <Input
              label="Phone number"
              type="tel"
              placeholder="+91 ..."
              error={errors.phone?.message}
              {...register('phone')}
            />
          </div>

          <fieldset className="space-y-2.5 rounded-input border border-border bg-bg/50 p-4">
            <legend className="px-1 text-sm font-semibold text-text">
              Notification Preferences
            </legend>
            <label className="flex items-center gap-2.5 text-sm text-text cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-border accent-primary"
                {...register('inAppNotifs')}
              />
              <span>In-app notifications</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm text-text cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-border accent-primary"
                {...register('emailNotifs')}
              />
              <span>Email alerts (master switch)</span>
            </label>
            <div className="grid gap-2 pt-2 pl-6 sm:grid-cols-2">
              {[
                ['catAnnouncements', 'Announcements & Tickets'],
                ['catClasses', 'Classes, Live & Cover'],
                ['catAttendance', 'Attendance'],
                ['catStudy', 'Materials & Assignments'],
                ['catTests', 'Tests, Quizzes & Marks'],
                ['catFees', 'Fees & Receipts'],
                ['catDoubts', 'Doubts'],
                ['catChat', 'Messages'],
              ].map(([name, label]) => (
                <label key={name} className="flex items-center gap-2 text-xs text-muted cursor-pointer">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 rounded border-border accent-primary"
                    {...register(name)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <p className="text-xs text-muted pt-1">
              Security emails (password resets and account credentials) are always sent.
            </p>
          </fieldset>

          <div className="flex justify-end">
            <Button
              type="submit"
              leftIcon={Save}
              loading={updateMutation.isPending}
              disabled={!isDirty && !updateMutation.isPending}
            >
              Save changes
            </Button>
          </div>
        </form>
      </Card>

      {/* Security card */}
      <Card title="Password & Sessions">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted">
            Change your password or revoke all active sessions across browsers and phones.
          </p>
          <div className="flex flex-wrap gap-2 shrink-0">
            <Link
              to="/change-password"
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text transition-opacity hover:bg-bg whitespace-nowrap"
            >
              <KeyRound className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Change password</span>
            </Link>
            <Button
              variant="danger"
              size="sm"
              leftIcon={LogOut}
              onClick={() => setLogoutAllOpen(true)}
            >
              Logout all devices
            </Button>
          </div>
        </div>
      </Card>

      <Modal
        open={logoutAllOpen}
        onClose={() => setLogoutAllOpen(false)}
        title="Sign out from all devices?"
        description="Every open session (including this one) will immediately stop working and require signing in again."
        footer={
          <>
            <Button variant="secondary" onClick={() => setLogoutAllOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={logoutAllMutation.isPending}
              onClick={handleConfirmLogoutAll}
            >
              Yes, sign out everywhere
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Use this if you signed in on a shared computer or lost a device.
        </p>
      </Modal>
    </div>
  );
}
