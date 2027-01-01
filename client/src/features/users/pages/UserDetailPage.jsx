import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileUp,
  IndianRupee,
  KeyRound,
  Link2,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  DatePicker,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import {
  uploadStudentDocumentSigned,
  useResetUserPasswordMutation,
  useUpdateUserMutation,
  useUserQuery,
  useUsersQuery,
} from '../api/useUsers.js';
import { TempPasswordModal } from '../components/TempPasswordModal.jsx';
import { AdminStudentIdCardPanel } from '../../idCard/components/AdminStudentIdCardPanel.jsx';
import {
  AdminStudentRemarksCard,
  TeacherAcademicCard,
} from '../components/UserAcademicSections.jsx';

const MAX_DOC_BYTES = 5 * 1024 * 1024;
const ALLOWED_DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

const editSchema = z.object({
  name: z.string().trim().min(2, { error: 'Name must be at least 2 characters' }),
  email: z
    .union([z.literal(''), z.email({ error: 'Enter a valid email address' })])
    .optional(),
  phone: z.string().trim().max(20).optional(),
  dob: z.string().optional(),
  gender: z.enum(['', 'male', 'female', 'other']).optional(),
  address: z.string().trim().max(300).optional(),
  qualification: z.string().trim().max(150).optional(),
  experience: z.string().trim().max(100).optional(),
  joinDate: z.string().optional(),
});

function formatBytes(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function UserDetailPage() {
  const { id } = useParams();
  const { toast } = useToast();
  const { user: currentAdmin } = useAuth();
  const docInputRef = useRef(null);

  const userQuery = useUserQuery(id);
  const updateMutation = useUpdateUserMutation(id);
  const resetMutation = useResetUserPasswordMutation(id);

  const [parentSearch, setParentSearch] = useState('');
  const [debouncedParentSearch, setDebouncedParentSearch] = useState('');
  const [consentParentId, setConsentParentId] = useState('');
  const [docLabel, setDocLabel] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);

  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetCreds, setResetCreds] = useState(null);
  const [removeParentTarget, setRemoveParentTarget] = useState(null);
  const [removeDocTarget, setRemoveDocTarget] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedParentSearch(parentSearch.trim()), 300);
    return () => clearTimeout(t);
  }, [parentSearch]);

  const user = userQuery.data;
  const isSelf = Boolean(user && currentAdmin && user.id === currentAdmin.id);

  const parentsSearchQuery = useUsersQuery(
    { role: 'parent', search: debouncedParentSearch, limit: 10 },
    { enabled: user?.role === 'student' && debouncedParentSearch.length >= 2 }
  );

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm({
    resolver: zodResolver(editSchema),
  });

  useEffect(() => {
    if (user) {
      reset({
        name: user.name || '',
        email: user.email || '',
        phone: user.phone || '',
        dob: user.studentProfile?.dob || '',
        gender: user.studentProfile?.gender || '',
        address: user.studentProfile?.address || '',
        qualification: user.teacherProfile?.qualification || '',
        experience: user.teacherProfile?.experience || '',
        joinDate: user.teacherProfile?.joinDate || '',
      });
      if (user.role === 'student') {
        setConsentParentId(
          user.studentProfile?.guardianConsent?.byId ||
            user.studentProfile?.parentIds?.[0] ||
            ''
        );
      }
    }
  }, [user, reset]);

  if (userQuery.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-60" />
        <Skeleton className="h-52 rounded-card" />
        <Skeleton className="h-44 rounded-card" />
      </div>
    );
  }

  if (userQuery.isError || !user) {
    return (
      <ErrorState
        title="Could not load user"
        message={userQuery.error?.message || 'User not found.'}
        onRetry={() => userQuery.refetch()}
      />
    );
  }

  const onSaveDetails = async (values) => {
    const payload = {
      name: values.name,
      email: values.email || '',
      phone: values.phone || '',
    };
    if (user.role === 'student') {
      payload.dob = values.dob || '';
      payload.gender = values.gender || '';
      payload.address = values.address || '';
    }
    if (user.role === 'teacher') {
      payload.teacherProfile = {
        qualification: values.qualification || '',
        experience: values.experience || '',
        joinDate: values.joinDate || '',
      };
    }

    try {
      await updateMutation.mutateAsync(payload);
      toast({ tone: 'success', title: 'Saved', message: 'User details updated.' });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Save failed',
        message: err?.message || 'Could not update user details.',
      });
    }
  };

  const handleToggleStatus = async () => {
    const nextStatus = user.status === 'active' ? 'inactive' : 'active';
    try {
      await updateMutation.mutateAsync({ status: nextStatus });
      setStatusModalOpen(false);
      toast({
        tone: 'success',
        title: nextStatus === 'active' ? 'Account activated' : 'Account deactivated',
        message:
          nextStatus === 'inactive'
            ? 'All active sessions for this user were ended.'
            : 'This user can sign in again.',
      });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Action failed',
        message: err?.message || 'Could not change account status.',
      });
    }
  };

  const handleResetPassword = async () => {
    try {
      const res = await resetMutation.mutateAsync();
      setResetModalOpen(false);
      setResetCreds([
        {
          label: `${user.name} (${user.role})`,
          username: res.username,
          password: res.temporaryPassword,
        },
      ]);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Reset failed',
        message: err?.message || 'Could not reset password.',
      });
    }
  };

  const handleLinkParent = async (parent) => {
    const currentIds = user.studentProfile?.parentIds || [];
    if (currentIds.includes(parent.id)) return;
    try {
      await updateMutation.mutateAsync({ parentIds: [...currentIds, parent.id] });
      setParentSearch('');
      setDebouncedParentSearch('');
      toast({ tone: 'success', title: 'Parent linked', message: `${parent.name} linked.` });
    } catch (err) {
      toast({ tone: 'error', title: 'Link failed', message: err?.message });
    }
  };

  const handleRemoveParentConfirmed = async () => {
    if (!removeParentTarget) return;
    const currentIds = user.studentProfile?.parentIds || [];
    const nextIds = currentIds.filter((pid) => pid !== removeParentTarget.id);
    const gaveConsent = user.studentProfile?.guardianConsent?.byId === removeParentTarget.id;

    try {
      await updateMutation.mutateAsync({
        parentIds: nextIds,
        ...(gaveConsent ? { clearConsentOnParentRemoval: true } : {}),
      });
      setRemoveParentTarget(null);
      toast({
        tone: 'info',
        title: 'Parent removed',
        message: gaveConsent
          ? 'Parent unlinked and guardian consent cleared.'
          : 'Parent unlinked from student.',
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Remove failed', message: err?.message });
    }
  };

  const handleRecordConsent = async () => {
    if (!consentParentId) return;
    try {
      await updateMutation.mutateAsync({ guardianConsent: { byId: consentParentId } });
      toast({
        tone: 'success',
        title: 'Guardian consent recorded',
        message: 'Consent timestamp saved against the selected parent.',
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  const handleDocumentUpload = async (e) => {
    const file = e.target.files?.[0];
    if (docInputRef.current) docInputRef.current.value = '';
    if (!file) return;

    const label = docLabel.trim() || file.name.replace(/\.[^.]+$/, '');
    if (!ALLOWED_DOC_TYPES.includes(file.type)) {
      toast({
        tone: 'error',
        title: 'Invalid file type',
        message: 'Upload a PDF, JPG, or PNG file.',
      });
      return;
    }
    if (file.size > MAX_DOC_BYTES) {
      toast({
        tone: 'error',
        title: 'File too large',
        message: 'Documents must be 5 MB or smaller.',
      });
      return;
    }

    setUploadingDoc(true);
    try {
      const uploaded = await uploadStudentDocumentSigned({ studentId: user.id, file });
      await updateMutation.mutateAsync({
        addDocument: {
          label,
          publicId: uploaded.publicId,
          name: uploaded.name,
        },
      });
      setDocLabel('');
      toast({
        tone: 'success',
        title: 'Document uploaded',
        message: 'Stored privately with expiring download links.',
      });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Upload failed',
        message: err?.message || 'Could not upload document.',
      });
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleDeleteDocumentConfirmed = async () => {
    if (!removeDocTarget) return;
    try {
      await updateMutation.mutateAsync({
        removeDocumentPublicId: removeDocTarget.publicId,
      });
      setRemoveDocTarget(null);
      toast({ tone: 'info', title: 'Document removed', message: 'Private file deleted.' });
    } catch (err) {
      toast({ tone: 'error', title: 'Delete failed', message: err?.message });
    }
  };

  const linkedParents = user.studentProfile?.parents || [];
  const consent = user.studentProfile?.guardianConsent;
  const consentParent = consent
    ? linkedParents.find((p) => p.id === consent.byId)
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={user.name}
        description={`@${user.username}${user.studentProfile?.admissionNo ? ` · ID: ${user.studentProfile.admissionNo}` : ''}`}
        badge={
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="primary">
              {user.role.charAt(0).toUpperCase() + user.role.slice(1)}
            </Badge>
            <Badge
              variant={user.status === 'active' ? 'success' : 'danger'}
              icon={user.status === 'active' ? CheckCircle2 : UserX}
            >
              {user.status === 'active' ? 'Active' : 'Inactive'}
            </Badge>
          </div>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {user.role === 'student' && (
              <>
                <Link
                  to={`/admin/users/${user.id}/history`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg whitespace-nowrap"
                >
                  <span>Academic History</span>
                </Link>
                <Link
                  to={`/admin/fees/students/${user.id}`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-input border border-primary/40 bg-primary/10 px-3 text-sm font-medium text-primary hover:bg-primary/15"
                >
                  <IndianRupee className="h-4 w-4" aria-hidden="true" />
                  <span>Fee Ledger</span>
                </Link>
              </>
            )}
            <Link
              to="/admin/users"
              className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Users</span>
            </Link>
          </div>
        }
      />

      {/* Basic profile & role fields */}
      <Card
        title="Profile Details"
        description="Role and username cannot be changed after creation."
        actions={<Avatar name={user.name} src={user.avatar?.url} size="md" />}
      >
        <form onSubmit={handleSubmit(onSaveDetails)} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Full name"
              required
              error={errors.name?.message}
              {...register('name')}
            />
            <Input label="Username" value={user.username} disabled />
            <Input
              label="Email"
              type="email"
              error={errors.email?.message}
              {...register('email')}
            />
            <Input
              label="Phone"
              type="tel"
              error={errors.phone?.message}
              {...register('phone')}
            />

            {user.role === 'student' && (
              <>
                <DatePicker
                  label="Date of birth"
                  error={errors.dob?.message}
                  {...register('dob')}
                />
                <Select
                  label="Gender"
                  error={errors.gender?.message}
                  options={[
                    { value: '', label: 'Not specified' },
                    { value: 'male', label: 'Male' },
                    { value: 'female', label: 'Female' },
                    { value: 'other', label: 'Other' },
                  ]}
                  {...register('gender')}
                />
                <div className="sm:col-span-2">
                  <Textarea label="Address" rows={2} {...register('address')} />
                </div>
              </>
            )}

            {user.role === 'teacher' && (
              <>
                <Input
                  label="Qualification"
                  error={errors.qualification?.message}
                  {...register('qualification')}
                />
                <Input
                  label="Experience"
                  error={errors.experience?.message}
                  {...register('experience')}
                />
                <DatePicker
                  label="Joining date"
                  error={errors.joinDate?.message}
                  {...register('joinDate')}
                />
              </>
            )}
          </div>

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

      {/* Teacher subjects & weekly availability */}
      {user.role === 'teacher' && (
        <TeacherAcademicCard user={user} updateMutation={updateMutation} />
      )}

      {/* Student parents, consent, and documents */}
      {user.role === 'student' && (
        <>
          <AdminStudentIdCardPanel studentId={user.id} />
          <AdminStudentRemarksCard student={user} />
          <Card
            title="Linked Parents"
            description="Only parent accounts can be linked. One parent may be linked to multiple siblings."
          >
            <div className="space-y-4">
              {linkedParents.length === 0 ? (
                <p className="text-sm text-muted">No parents linked yet.</p>
              ) : (
                <ul className="space-y-2">
                  {linkedParents.map((p) => (
                    <li
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg p-3 text-sm"
                    >
                      <div>
                        <Link
                          to={`/admin/users/${p.id}`}
                          className="font-semibold text-primary hover:underline"
                        >
                          {p.name}
                        </Link>{' '}
                        <span className="text-xs text-muted">@{p.username}</span>
                        <p className="text-xs text-muted">
                          {p.email || p.phone || 'No contact info'}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        leftIcon={X}
                        className="text-danger hover:bg-danger/10"
                        onClick={() => setRemoveParentTarget(p)}
                      >
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="space-y-2 pt-2">
                <Input
                  label="Link an existing parent"
                  placeholder="Search parent by name, username, email, or phone..."
                  leftIcon={Search}
                  value={parentSearch}
                  onChange={(e) => setParentSearch(e.target.value)}
                />
                {debouncedParentSearch.length >= 2 && (
                  <div className="rounded-input border border-border bg-bg p-2 space-y-1">
                    {parentsSearchQuery.isPending ? (
                      <p className="px-2 py-1 text-xs text-muted">Searching...</p>
                    ) : (parentsSearchQuery.data?.users || []).length === 0 ? (
                      <p className="px-2 py-1 text-xs text-muted">No matching parents found.</p>
                    ) : (
                      parentsSearchQuery.data.users.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleLinkParent(p)}
                          className="flex w-full items-center justify-between rounded-input px-2.5 py-2 text-left text-sm hover:bg-surface cursor-pointer"
                        >
                          <span>
                            <span className="font-medium text-text">{p.name}</span>{' '}
                            <span className="text-xs text-muted">@{p.username}</span>
                          </span>
                          <Link2 className="h-4 w-4 text-primary" aria-hidden="true" />
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          </Card>

          <Card
            title="Guardian Consent"
            description="Record guardian consent against a linked parent account."
          >
            <div className="space-y-4">
              {consent ? (
                <div className="flex items-start gap-2.5 rounded-input border border-success/35 bg-success/8 p-3.5 text-sm">
                  <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
                  <div>
                    <p className="font-semibold text-text">
                      Consent recorded by {consentParent?.name || 'linked parent'}
                    </p>
                    <p className="text-xs text-muted">
                      At {new Date(consent.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted">No guardian consent recorded yet.</p>
              )}

              {linkedParents.length > 0 && (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <Select
                    label="Select linked parent"
                    value={consentParentId}
                    onChange={(e) => setConsentParentId(e.target.value)}
                    options={linkedParents.map((p) => ({
                      value: p.id,
                      label: `${p.name} (@${p.username})`,
                    }))}
                  />
                  <Button
                    variant="primary"
                    loading={updateMutation.isPending}
                    onClick={handleRecordConsent}
                  >
                    Record Consent
                  </Button>
                </div>
              )}
            </div>
          </Card>

          <Card
            title="Student Documents"
            description="Private PDF, JPG, or PNG files (max 5 MB). Links expire after 10 minutes."
          >
            <div className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <Input
                  label="Document label"
                  placeholder="e.g. Class 10 Marksheet"
                  value={docLabel}
                  onChange={(e) => setDocLabel(e.target.value)}
                />
                <Button
                  variant="secondary"
                  leftIcon={FileUp}
                  loading={uploadingDoc}
                  onClick={() => docInputRef.current?.click()}
                >
                  Upload Document
                </Button>
                <input
                  ref={docInputRef}
                  type="file"
                  accept="application/pdf,image/jpeg,image/png"
                  className="sr-only"
                  onChange={handleDocumentUpload}
                />
              </div>

              {(user.studentProfile?.documents || []).length === 0 ? (
                <p className="text-sm text-muted">No documents uploaded yet.</p>
              ) : (
                <ul className="space-y-2">
                  {user.studentProfile.documents.map((doc) => (
                    <li
                      key={doc.publicId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg p-3 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-text truncate">{doc.label}</p>
                        <p className="text-xs text-muted truncate">
                          {doc.name} · {formatBytes(doc.size)} · {doc.type}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {doc.downloadUrl && (
                          <a
                            href={doc.downloadUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-xs font-medium text-primary hover:bg-bg"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Open (10m)</span>
                          </a>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete ${doc.label}`}
                          className="text-danger hover:bg-danger/10"
                          onClick={() => setRemoveDocTarget(doc)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        </>
      )}

      {/* Parent children list */}
      {user.role === 'parent' && (
        <Card title="Linked Children">
          {(user.children || []).length === 0 ? (
            <p className="text-sm text-muted">No students linked to this parent yet.</p>
          ) : (
            <ul className="space-y-2">
              {user.children.map((child) => (
                <li
                  key={child.id}
                  className="flex items-center justify-between gap-2 rounded-input border border-border bg-bg p-3 text-sm"
                >
                  <div>
                    <Link
                      to={`/admin/users/${child.id}`}
                      className="font-semibold text-primary hover:underline"
                    >
                      {child.name}
                    </Link>
                    <p className="text-xs text-muted">
                      {child.admissionNo || child.username}
                    </p>
                  </div>
                  <Badge variant={child.status === 'active' ? 'success' : 'danger'}>
                    {child.status}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {/* Security actions */}
      <Card
        title="Account Controls"
        description={
          isSelf
            ? 'You cannot deactivate or admin-reset your own account.'
            : 'Accounts are deactivated, never permanently deleted.'
        }
      >
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            leftIcon={KeyRound}
            disabled={isSelf}
            onClick={() => setResetModalOpen(true)}
          >
            Reset Password
          </Button>
          <Button
            variant={user.status === 'active' ? 'danger' : 'primary'}
            leftIcon={user.status === 'active' ? UserX : UserCheck}
            disabled={isSelf}
            onClick={() => setStatusModalOpen(true)}
          >
            {user.status === 'active' ? 'Deactivate Account' : 'Activate Account'}
          </Button>
        </div>
      </Card>

      {/* Confirm activate/deactivate */}
      <Modal
        open={statusModalOpen}
        onClose={() => setStatusModalOpen(false)}
        title={user.status === 'active' ? 'Deactivate account?' : 'Activate account?'}
        description={
          user.status === 'active'
            ? 'This user will be signed out of all devices immediately and blocked from logging in.'
            : 'This user will be allowed to sign in again.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setStatusModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant={user.status === 'active' ? 'danger' : 'primary'}
              loading={updateMutation.isPending}
              onClick={handleToggleStatus}
            >
              {user.status === 'active' ? 'Deactivate' : 'Activate'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Account: <strong className="text-text">{user.name} (@{user.username})</strong>
        </p>
      </Modal>

      {/* Confirm reset password */}
      <Modal
        open={resetModalOpen}
        onClose={() => setResetModalOpen(false)}
        title="Reset user password?"
        description="Generates a new temporary password, ends all existing sessions, and forces a password change on next login."
        footer={
          <>
            <Button variant="secondary" onClick={() => setResetModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="accent"
              loading={resetMutation.isPending}
              onClick={handleResetPassword}
            >
              Reset Password
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Account: <strong className="text-text">{user.name} (@{user.username})</strong>
        </p>
      </Modal>

      {/* Confirm remove parent (warns when clearing consent!) */}
      <Modal
        open={Boolean(removeParentTarget)}
        onClose={() => setRemoveParentTarget(null)}
        title="Remove linked parent?"
        description={
          removeParentTarget &&
          consent?.byId === removeParentTarget.id
            ? 'Warning: this parent gave guardian consent. Removing them will clear the recorded consent.'
            : 'This parent will no longer be linked to this student.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoveParentTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={updateMutation.isPending}
              onClick={handleRemoveParentConfirmed}
            >
              {removeParentTarget && consent?.byId === removeParentTarget.id
                ? 'Remove & Clear Consent'
                : 'Remove Parent'}
            </Button>
          </>
        }
      >
        {removeParentTarget && (
          <p className="text-sm text-muted">
            Parent:{' '}
            <strong className="text-text">
              {removeParentTarget.name} (@{removeParentTarget.username})
            </strong>
          </p>
        )}
      </Modal>

      {/* Confirm delete document */}
      <Modal
        open={Boolean(removeDocTarget)}
        onClose={() => setRemoveDocTarget(null)}
        title="Remove document?"
        description="The private file will be permanently removed from Cloudinary."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoveDocTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={updateMutation.isPending}
              onClick={handleDeleteDocumentConfirmed}
            >
              Remove Document
            </Button>
          </>
        }
      >
        {removeDocTarget && (
          <p className="text-sm text-muted">
            Document: <strong className="text-text">{removeDocTarget.label}</strong>
          </p>
        )}
      </Modal>

      {/* One-time temp password modal after admin reset */}
      <TempPasswordModal
        open={Boolean(resetCreds)}
        credentials={resetCreds || []}
        onClose={() => setResetCreds(null)}
      />
    </div>
  );
}
