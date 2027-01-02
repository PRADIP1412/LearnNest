import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertCircle,
  ArrowLeft,
  Link2,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  DatePicker,
  Input,
  Modal,
  PageHeader,
  Select,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { useCreateUserMutation, useUsersQuery } from '../api/useUsers.js';
import { TempPasswordModal } from '../components/TempPasswordModal.jsx';

const RESERVED_STUDENT_ID_RE = /^ln\d{4}-\d{4,}$/i;

const createFormSchema = z
  .object({
    role: z.enum(['student', 'teacher', 'parent', 'accountant', 'admin']),
    username: z.string().trim().optional(),
    name: z.string().trim().min(2, { error: 'Name must be at least 2 characters' }),
    email: z
      .union([z.literal(''), z.email({ error: 'Enter a valid email address' })])
      .optional(),
    phone: z.string().trim().max(20).optional(),

    // Student fields
    dob: z.string().optional(),
    gender: z.enum(['', 'male', 'female', 'other']).optional(),
    address: z.string().trim().max(300).optional(),

    // Inline new parent
    addNewParent: z.boolean().optional(),
    parentUsername: z.string().trim().optional(),
    parentName: z.string().trim().optional(),
    parentEmail: z
      .union([z.literal(''), z.email({ error: 'Enter a valid parent email' })])
      .optional(),
    parentPhone: z.string().trim().max(20).optional(),

    // Teacher fields
    qualification: z.string().trim().max(150).optional(),
    experience: z.string().trim().max(100).optional(),
    joinDate: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.role !== 'student' && !data.username) {
      ctx.addIssue({
        code: 'custom',
        path: ['username'],
        message: 'Username is required for teacher, parent, accountant, and admin accounts',
      });
    }
    if (data.username && RESERVED_STUDENT_ID_RE.test(data.username)) {
      ctx.addIssue({
        code: 'custom',
        path: ['username'],
        message: 'Cannot use the reserved student ID format (e.g. LN2026-0001)',
      });
    }
    if (data.role === 'student' && data.addNewParent) {
      if (!data.parentName || data.parentName.length < 2) {
        ctx.addIssue({
          code: 'custom',
          path: ['parentName'],
          message: 'Enter parent full name',
        });
      }
      if (!data.parentUsername || data.parentUsername.length < 3) {
        ctx.addIssue({
          code: 'custom',
          path: ['parentUsername'],
          message: 'Enter a parent username (at least 3 characters)',
        });
      } else if (RESERVED_STUDENT_ID_RE.test(data.parentUsername)) {
        ctx.addIssue({
          code: 'custom',
          path: ['parentUsername'],
          message: 'Parent username cannot use the reserved student ID format',
        });
      }
    }
  });

export default function UserCreatePage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const createMutation = useCreateUserMutation();

  const [parentSearch, setParentSearch] = useState('');
  const [debouncedParentSearch, setDebouncedParentSearch] = useState('');
  const [linkedParents, setLinkedParents] = useState([]);

  const [pendingPayload, setPendingPayload] = useState(null);
  const [duplicateWarning, setDuplicateWarning] = useState(null);
  const [parentMatchWarning, setParentMatchWarning] = useState(null);
  const [createdCredentials, setCreatedCredentials] = useState(null);
  const [createdUserId, setCreatedUserId] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedParentSearch(parentSearch.trim()), 300);
    return () => clearTimeout(t);
  }, [parentSearch]);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(createFormSchema),
    defaultValues: {
      role: 'student',
      username: '',
      name: '',
      email: '',
      phone: '',
      dob: '',
      gender: '',
      address: '',
      addNewParent: false,
      parentUsername: '',
      parentName: '',
      parentEmail: '',
      parentPhone: '',
      qualification: '',
      experience: '',
      joinDate: '',
    },
  });

  const role = watch('role');
  const addNewParent = watch('addNewParent');

  const parentsQuery = useUsersQuery(
    { role: 'parent', search: debouncedParentSearch, limit: 10 },
    { enabled: role === 'student' && debouncedParentSearch.length >= 2 }
  );

  const buildPayload = (values) => {
    const payload = {
      role: values.role,
      name: values.name.trim(),
      email: values.email?.trim() || '',
      phone: values.phone?.trim() || '',
    };

    if (values.username?.trim()) {
      payload.username = values.username.trim().toLowerCase();
    }

    if (values.role === 'student') {
      payload.dob = values.dob || '';
      payload.gender = values.gender || '';
      payload.address = values.address?.trim() || '';
      payload.parentIds = linkedParents.map((p) => p.id);

      if (values.addNewParent) {
        payload.newParent = {
          username: values.parentUsername.trim().toLowerCase(),
          name: values.parentName.trim(),
          email: values.parentEmail?.trim() || '',
          phone: values.parentPhone?.trim() || '',
        };
      }
    }

    if (values.role === 'teacher') {
      payload.teacherProfile = {
        qualification: values.qualification?.trim() || '',
        experience: values.experience?.trim() || '',
        joinDate: values.joinDate || '',
      };
    }

    return payload;
  };

  const submitPayload = async (payload) => {
    try {
      const result = await createMutation.mutateAsync(payload);
      const creds = [
        {
          label: `${result.user.name} (${result.user.role})`,
          username: result.user.username,
          password: result.temporaryPassword,
        },
      ];
      if (result.createdParent) {
        creds.push({
          label: `${result.createdParent.name} (parent)`,
          username: result.createdParent.username,
          password: result.createdParent.temporaryPassword,
        });
      }
      setDuplicateWarning(null);
      setParentMatchWarning(null);
      setPendingPayload(null);
      setCreatedUserId(result.user.id);
      setCreatedCredentials(creds);
    } catch (err) {
      if (err?.code === 'DUPLICATE_STUDENT_WARNING') {
        setPendingPayload(payload);
        setDuplicateWarning(err.fields?.matches || []);
        return;
      }
      if (err?.code === 'EXISTING_PARENT_MATCH') {
        setPendingPayload(payload);
        setParentMatchWarning(err.fields?.matches || []);
        return;
      }
      if (err?.fields) {
        for (const [field, message] of Object.entries(err.fields)) {
          if (field === 'newParent.username') setError('parentUsername', { message });
          else if (field === 'username') setError('username', { message });
        }
      }
      toast({
        tone: 'error',
        title: 'Could not create user',
        message: err?.message || 'Please check the form and try again.',
      });
    }
  };

  const onSubmit = (values) => submitPayload(buildPayload(values));

  const addExistingParent = (parent) => {
    if (!linkedParents.some((p) => p.id === parent.id)) {
      setLinkedParents((prev) => [...prev, parent]);
    }
    setParentSearch('');
    setDebouncedParentSearch('');
  };

  const linkMatchedParentInstead = async (parent) => {
    if (!pendingPayload) return;
    const nextParentIds = [...new Set([...(pendingPayload.parentIds || []), parent.id])];
    const nextPayload = { ...pendingPayload, parentIds: nextParentIds };
    delete nextPayload.newParent;
    setValue('addNewParent', false);
    setLinkedParents((prev) =>
      prev.some((p) => p.id === parent.id) ? prev : [...prev, parent]
    );
    setParentMatchWarning(null);
    await submitPayload(nextPayload);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Add User"
        description="Create a student, teacher, parent, accountant, or admin account with a one-time temporary password."
        actions={
          <Link
            to="/admin/users"
            className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:bg-bg"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to users</span>
          </Link>
        }
      />

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
        <Card title="Basic Information">
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Role"
              required
              error={errors.role?.message}
              options={[
                { value: 'student', label: 'Student' },
                { value: 'teacher', label: 'Teacher' },
                { value: 'parent', label: 'Parent' },
                { value: 'accountant', label: 'Accountant' },
                { value: 'admin', label: 'Admin' },
              ]}
              {...register('role')}
            />
            <Input
              label="Username"
              required={role !== 'student'}
              placeholder={
                role === 'student'
                  ? 'Leave blank to use auto Student ID (e.g. LN2026-0001)'
                  : 'e.g. mr.sharma'
              }
              hint={
                role === 'student'
                  ? 'Student ID is always generated automatically and cannot be reused.'
                  : 'Must be unique and cannot use the reserved LN2026-0001 format.'
              }
              error={errors.username?.message}
              {...register('username')}
            />
            <Input
              label="Full name"
              required
              placeholder="Full name"
              error={errors.name?.message}
              {...register('name')}
            />
            <Input
              label="Email address"
              type="email"
              placeholder="Optional (siblings may share a parent email)"
              error={errors.email?.message}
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
        </Card>

        {role === 'student' && (
          <>
            <Card title="Student Details">
              <div className="grid gap-4 sm:grid-cols-2">
                <DatePicker
                  label="Date of birth"
                  error={errors.dob?.message}
                  hint="Used to warn about duplicate student entries."
                  {...register('dob')}
                />
                <Select
                  label="Gender"
                  error={errors.gender?.message}
                  options={[
                    { value: '', label: 'Select gender (optional)' },
                    { value: 'male', label: 'Male' },
                    { value: 'female', label: 'Female' },
                    { value: 'other', label: 'Other' },
                  ]}
                  {...register('gender')}
                />
                <div className="sm:col-span-2">
                  <Textarea
                    label="Address"
                    rows={2}
                    placeholder="Residential address"
                    error={errors.address?.message}
                    {...register('address')}
                  />
                </div>
              </div>
            </Card>

            <Card
              title="Parents / Guardians"
              description="Link existing parent accounts and/or create a new parent in the same transaction."
            >
              <div className="space-y-4">
                <div className="space-y-2">
                  <Input
                    label="Search existing parent"
                    placeholder="Search by parent name, username, email, or phone..."
                    leftIcon={Search}
                    value={parentSearch}
                    onChange={(e) => setParentSearch(e.target.value)}
                  />
                  {debouncedParentSearch.length >= 2 && (
                    <div className="rounded-input border border-border bg-bg p-2 space-y-1">
                      {parentsQuery.isPending ? (
                        <p className="px-2 py-1 text-xs text-muted">Searching parents...</p>
                      ) : (parentsQuery.data?.users || []).length === 0 ? (
                        <p className="px-2 py-1 text-xs text-muted">No matching parent accounts found.</p>
                      ) : (
                        parentsQuery.data.users.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => addExistingParent(p)}
                            className="flex w-full items-center justify-between gap-2 rounded-input px-2.5 py-2 text-left text-sm hover:bg-surface cursor-pointer"
                          >
                            <span className="min-w-0">
                              <span className="font-medium text-text">{p.name}</span>{' '}
                              <span className="text-xs text-muted">@{p.username}</span>
                              <span className="block text-xs text-muted">
                                {p.phone || p.email || 'No contact info'}
                              </span>
                            </span>
                            <Link2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {linkedParents.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {linkedParents.map((p) => (
                      <span
                        key={p.id}
                        className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-medium text-text"
                      >
                        {p.name} (@{p.username})
                        <button
                          type="button"
                          aria-label={`Remove ${p.name}`}
                          onClick={() =>
                            setLinkedParents((prev) => prev.filter((item) => item.id !== p.id))
                          }
                          className="rounded-full p-0.5 text-muted hover:text-danger cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <label className="flex items-center gap-2.5 text-sm font-medium text-text cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-border accent-primary"
                    {...register('addNewParent')}
                  />
                  <span>Create a new parent account along with this student</span>
                </label>

                {addNewParent && (
                  <div className="grid gap-4 rounded-input border border-border bg-bg/50 p-4 sm:grid-cols-2">
                    <Input
                      label="Parent username"
                      required
                      placeholder="e.g. rajesh.patel"
                      error={errors.parentUsername?.message}
                      {...register('parentUsername')}
                    />
                    <Input
                      label="Parent full name"
                      required
                      placeholder="Parent name"
                      error={errors.parentName?.message}
                      {...register('parentName')}
                    />
                    <Input
                      label="Parent email"
                      type="email"
                      placeholder="Optional"
                      error={errors.parentEmail?.message}
                      {...register('parentEmail')}
                    />
                    <Input
                      label="Parent phone"
                      type="tel"
                      placeholder="+91 ..."
                      error={errors.parentPhone?.message}
                      {...register('parentPhone')}
                    />
                  </div>
                )}
              </div>
            </Card>
          </>
        )}

        {role === 'teacher' && (
          <Card title="Teacher Details">
            <div className="grid gap-4 sm:grid-cols-3">
              <Input
                label="Qualification"
                placeholder="e.g. M.Sc. Physics"
                error={errors.qualification?.message}
                {...register('qualification')}
              />
              <Input
                label="Experience"
                placeholder="e.g. 5 years"
                error={errors.experience?.message}
                {...register('experience')}
              />
              <DatePicker
                label="Joining date"
                error={errors.joinDate?.message}
                {...register('joinDate')}
              />
            </div>
          </Card>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <Link
            to="/admin/users"
            className="inline-flex h-10 items-center rounded-input border border-border bg-surface px-4 text-sm font-medium text-text hover:bg-bg"
          >
            Cancel
          </Link>
          <Button
            type="submit"
            leftIcon={UserPlus}
            loading={createMutation.isPending}
          >
            Create Account
          </Button>
        </div>
      </form>

      {/* Duplicate student warning modal */}
      <Modal
        open={Boolean(duplicateWarning)}
        onClose={() => setDuplicateWarning(null)}
        title="Possible duplicate student"
        description="An existing student matches this name and date of birth. Review before continuing."
        footer={
          <>
            <Button variant="secondary" onClick={() => setDuplicateWarning(null)}>
              Cancel
            </Button>
            <Button
              variant="accent"
              loading={createMutation.isPending}
              onClick={() => submitPayload({ ...pendingPayload, confirmDuplicate: true })}
            >
              Create anyway
            </Button>
          </>
        }
      >
        <ul className="space-y-2">
          {(duplicateWarning || []).map((m) => (
            <li
              key={m.id}
              className="flex items-center justify-between gap-2 rounded-input border border-border bg-bg p-3 text-sm"
            >
              <div>
                <p className="font-semibold text-text">{m.name}</p>
                <p className="text-xs text-muted">
                  {m.admissionNo || m.username} · DOB: {m.dob}
                </p>
              </div>
              <Badge variant={m.status === 'active' ? 'success' : 'danger'}>
                {m.status}
              </Badge>
            </li>
          ))}
        </ul>
      </Modal>

      {/* Existing parent match modal */}
      <Modal
        open={Boolean(parentMatchWarning)}
        onClose={() => setParentMatchWarning(null)}
        title="Existing parent found"
        description="A parent account already matches this email or phone. Link them instead to keep siblings under one parent."
        footer={
          <>
            <Button variant="secondary" onClick={() => setParentMatchWarning(null)}>
              Cancel
            </Button>
            <Button
              variant="accent"
              loading={createMutation.isPending}
              onClick={() => submitPayload({ ...pendingPayload, confirmNewParent: true })}
            >
              Create new parent anyway
            </Button>
          </>
        }
      >
        <div className="space-y-2.5">
          {(parentMatchWarning || []).map((p) => (
            <div
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg p-3 text-sm"
            >
              <div>
                <p className="font-semibold text-text">
                  {p.name} <span className="font-normal text-muted">@{p.username}</span>
                </p>
                <p className="text-xs text-muted">{p.email || p.phone}</p>
              </div>
              <Button
                size="sm"
                variant="primary"
                loading={createMutation.isPending}
                onClick={() => linkMatchedParentInstead(p)}
              >
                Link this parent
              </Button>
            </div>
          ))}
          <div className="flex items-start gap-2 pt-1 text-xs text-muted">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Creating a duplicate parent makes sibling management harder later.</span>
          </div>
        </div>
      </Modal>

      {/* One-time temporary password modal */}
      <TempPasswordModal
        open={Boolean(createdCredentials)}
        credentials={createdCredentials || []}
        onClose={() => {
          setCreatedCredentials(null);
          navigate(createdUserId ? `/admin/users/${createdUserId}` : '/admin/users', {
            replace: true,
          });
        }}
      />
    </div>
  );
}
