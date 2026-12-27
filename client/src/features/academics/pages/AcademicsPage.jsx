import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Edit3,
  FileText,
  Plus,
  RotateCcw,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Table,
  Tabs,
  useToast,
} from '../../../components/ui/index.js';
import {
  formatCourseLabel,
  useCoursesQuery,
  useCreateCourseMutation,
  useCreateSubjectMutation,
  useSubjectsQuery,
  useUpdateCourseMutation,
  useUpdateSubjectMutation,
} from '../api/useAcademics.js';

const MEDIUM_OPTIONS = [
  { value: 'English', label: 'English' },
  { value: 'Gujarati', label: 'Gujarati' },
];

const TABS = [
  { value: 'courses', label: 'Courses' },
  { value: 'subjects', label: 'Subjects & Syllabus' },
];

export default function AcademicsPage() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState('courses');
  const [statusFilter, setStatusFilter] = useState('');
  const [mediumFilter, setMediumFilter] = useState('');
  const [standardFilter, setStandardFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');

  const coursesQuery = useCoursesQuery({ limit: 500 });
  const subjectsQuery = useSubjectsQuery({
    limit: 500,
    courseId: courseFilter || undefined,
    medium: courseFilter ? undefined : mediumFilter || undefined,
    standard: courseFilter ? undefined : standardFilter || undefined,
    status: statusFilter || undefined,
  });

  const createCourse = useCreateCourseMutation();
  const updateCourse = useUpdateCourseMutation();
  const createSubject = useCreateSubjectMutation();
  const updateSubject = useUpdateSubjectMutation();

  // Course modal state
  const [courseModal, setCourseModal] = useState(null);
  const [courseName, setCourseName] = useState('');
  const [courseStream, setCourseStream] = useState('');
  const [courseMedium, setCourseMedium] = useState('English');

  // Subject modal state
  const [subjectModal, setSubjectModal] = useState(null);
  const [subjectCourseId, setSubjectCourseId] = useState('');
  const [subjectName, setSubjectName] = useState('');

  // Archive confirm modal
  const [archiveTarget, setArchiveTarget] = useState(null);

  const allCourses = coursesQuery.data?.courses || [];
  const activeCourses = allCourses.filter((c) => c.status === 'active');
  const standardOptions = Array.from(new Set(allCourses.map((c) => c.name))).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );
  const filteredCourseOptions = allCourses.filter((c) => {
    if (mediumFilter && (c.medium || 'English') !== mediumFilter) return false;
    if (standardFilter && c.name !== standardFilter) return false;
    return true;
  });
  const filteredCourses = allCourses.filter((c) => {
    if (statusFilter && c.status !== statusFilter) return false;
    if (mediumFilter && (c.medium || 'English') !== mediumFilter) return false;
    if (standardFilter && c.name !== standardFilter) return false;
    return true;
  });
  const subjects = subjectsQuery.data?.subjects || [];

  const openCreateCourse = () => {
    setCourseName('');
    setCourseStream('');
    setCourseMedium(mediumFilter || 'English');
    setCourseModal({ mode: 'create' });
  };

  const openEditCourse = (item) => {
    setCourseName(item.name);
    setCourseStream(item.stream || '');
    setCourseMedium(item.medium || 'English');
    setCourseModal({ mode: 'edit', item });
  };

  const handleSaveCourse = async (e) => {
    e.preventDefault();
    try {
      if (courseModal.mode === 'create') {
        await createCourse.mutateAsync({
          name: courseName.trim(),
          stream: courseStream.trim(),
          medium: courseMedium,
        });
        toast({ tone: 'success', title: 'Course created' });
      } else {
        await updateCourse.mutateAsync({
          id: courseModal.item.id,
          name: courseName.trim(),
          stream: courseStream.trim(),
          medium: courseMedium,
        });
        toast({ tone: 'success', title: 'Course updated' });
      }
      setCourseModal(null);
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  const openCreateSubject = () => {
    setSubjectCourseId(activeCourses[0]?.id || '');
    setSubjectName('');
    setSubjectModal({ mode: 'create' });
  };

  const openEditSubject = (item) => {
    setSubjectCourseId(item.courseId);
    setSubjectName(item.name);
    setSubjectModal({ mode: 'edit', item });
  };

  const handleSaveSubject = async (e) => {
    e.preventDefault();
    try {
      if (subjectModal.mode === 'create') {
        await createSubject.mutateAsync({
          courseId: subjectCourseId,
          name: subjectName.trim(),
        });
        toast({ tone: 'success', title: 'Subject created' });
      } else {
        await updateSubject.mutateAsync({
          id: subjectModal.item.id,
          name: subjectName.trim(),
        });
        toast({ tone: 'success', title: 'Subject updated' });
      }
      setSubjectModal(null);
    } catch (err) {
      toast({ tone: 'error', title: 'Failed', message: err?.message });
    }
  };

  const handleConfirmArchive = async () => {
    if (!archiveTarget) return;
    const nextStatus = archiveTarget.item.status === 'active' ? 'archived' : 'active';
    try {
      if (archiveTarget.kind === 'course') {
        await updateCourse.mutateAsync({ id: archiveTarget.item.id, status: nextStatus });
      } else {
        await updateSubject.mutateAsync({ id: archiveTarget.item.id, status: nextStatus });
      }
      setArchiveTarget(null);
      toast({
        tone: 'success',
        title: nextStatus === 'archived' ? 'Archived' : 'Restored',
      });
    } catch (err) {
      toast({ tone: 'error', title: 'Action blocked', message: err?.message });
    }
  };

  const courseColumns = [
    { key: 'name', label: 'Course' },
    { key: 'stream', label: 'Stream', render: (c) => c.stream || '—' },
    {
      key: 'medium',
      label: 'Medium',
      render: (c) => (
        <Badge variant={(c.medium || 'English') === 'Gujarati' ? 'accent' : 'primary'}>
          {c.medium || 'English'}
        </Badge>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (c) => (
        <Badge
          variant={c.status === 'active' ? 'success' : 'neutral'}
          icon={c.status === 'active' ? CheckCircle2 : Archive}
        >
          {c.status === 'active' ? 'Active' : 'Archived'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (c) => (
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="secondary" leftIcon={Edit3} onClick={() => openEditCourse(c)}>
            Edit
          </Button>
          <Button
            size="sm"
            variant="ghost"
            leftIcon={c.status === 'active' ? Archive : RotateCcw}
            className={c.status === 'active' ? 'text-danger hover:bg-danger/10' : 'text-primary'}
            onClick={() => setArchiveTarget({ kind: 'course', item: c })}
          >
            {c.status === 'active' ? 'Archive' : 'Restore'}
          </Button>
        </div>
      ),
    },
  ];

  const subjectColumns = [
    {
      key: 'name',
      label: 'Subject',
      render: (s) => (
        <div className="min-w-0">
          <p className="font-semibold text-text">{s.name}</p>
          {s.hasDraft && (
            <Badge variant="accent" className="mt-1">Draft pending</Badge>
          )}
        </div>
      ),
    },
    {
      key: 'course',
      label: 'Course',
      render: (s) => formatCourseLabel(s.course),
    },
    {
      key: 'syllabus',
      label: 'Syllabus',
      render: (s) => (
        <span className="text-sm text-muted">
          {s.unitCount ?? 0} units · {s.topicCount ?? 0} topics
          {s.bookCount > 0 ? ` · ${s.bookCount} book${s.bookCount === 1 ? '' : 's'}` : ''}
          {s.version > 0 ? ` · v${s.version}` : ''}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (s) => (
        <Badge
          variant={s.status === 'active' ? 'success' : 'neutral'}
          icon={s.status === 'active' ? CheckCircle2 : Archive}
        >
          {s.status === 'active' ? 'Active' : 'Archived'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (s) => (
        <div className="flex flex-wrap justify-end gap-2">
          <Link
            to={`/admin/subjects/${s.id}/syllabus`}
            className="inline-flex h-8 items-center gap-1.5 rounded-input border border-primary/40 bg-primary/10 px-3 text-sm font-medium text-primary hover:bg-primary/15 whitespace-nowrap"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Syllabus</span>
          </Link>
          <Button size="sm" variant="secondary" leftIcon={Edit3} onClick={() => openEditSubject(s)}>
            Edit
          </Button>
          <Button
            size="sm"
            variant="ghost"
            leftIcon={s.status === 'active' ? Archive : RotateCcw}
            className={s.status === 'active' ? 'text-danger hover:bg-danger/10' : 'text-primary'}
            onClick={() => setArchiveTarget({ kind: 'subject', item: s })}
          >
            {s.status === 'active' ? 'Archive' : 'Restore'}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Academics"
        description="Manage courses, subjects, and smart syllabi. Records in use are archived instead of deleted."
        actions={
          activeTab === 'courses' ? (
            <Button leftIcon={Plus} onClick={openCreateCourse}>
              Add Course
            </Button>
          ) : (
            <Button
              leftIcon={Plus}
              disabled={activeCourses.length === 0}
              onClick={openCreateSubject}
            >
              Add Subject
            </Button>
          )
        }
      />

      <Card padding="none">
        <div className="px-4 pt-3 sm:px-5">
          <Tabs
            items={TABS}
            value={activeTab}
            onChange={setActiveTab}
            ariaLabel="Academic sections"
          />
        </div>

        <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-2 lg:grid-cols-4 sm:px-5">
          <Select
            aria-label="Filter by medium"
            value={mediumFilter}
            onChange={(e) => {
              setMediumFilter(e.target.value);
              setCourseFilter('');
            }}
            options={[
              { value: '', label: 'All mediums' },
              ...MEDIUM_OPTIONS,
            ]}
          />
          <Select
            aria-label="Filter by standard"
            value={standardFilter}
            onChange={(e) => {
              setStandardFilter(e.target.value);
              setCourseFilter('');
            }}
            options={[
              { value: '', label: 'All standards' },
              ...standardOptions.map((st) => ({ value: st, label: st })),
            ]}
          />
          <Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={[
              { value: '', label: 'All statuses' },
              { value: 'active', label: 'Active' },
              { value: 'archived', label: 'Archived' },
            ]}
          />
          {activeTab === 'subjects' && (
            <Select
              aria-label="Filter by course"
              value={courseFilter}
              onChange={(e) => setCourseFilter(e.target.value)}
              options={[
                { value: '', label: `All courses (${filteredCourseOptions.length})` },
                ...filteredCourseOptions.map((c) => ({
                  value: c.id,
                  label: formatCourseLabel(c),
                })),
              ]}
            />
          )}
        </div>

        <div className="p-4 sm:p-5">
          {activeTab === 'courses' ? (
            coursesQuery.isPending ? (
              <div className="space-y-3">
                <Skeleton className="h-12 rounded-card" />
                <Skeleton className="h-12 rounded-card" />
              </div>
            ) : coursesQuery.isError ? (
              <ErrorState message={coursesQuery.error?.message} onRetry={() => coursesQuery.refetch()} />
            ) : filteredCourses.length === 0 ? (
              <EmptyState
                icon={BookOpen}
                title="No courses yet"
                description="Create a course such as Class 11 (Science) to add subjects and batches."
                action={<Button size="sm" onClick={openCreateCourse}>Add Course</Button>}
              />
            ) : (
              <Table caption="Courses" columns={courseColumns} rows={filteredCourses} />
            )
          ) : subjectsQuery.isPending ? (
            <div className="space-y-3">
              <Skeleton className="h-12 rounded-card" />
              <Skeleton className="h-12 rounded-card" />
            </div>
          ) : subjectsQuery.isError ? (
            <ErrorState message={subjectsQuery.error?.message} onRetry={() => subjectsQuery.refetch()} />
          ) : subjects.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title="No subjects yet"
              description="Add subjects under an active course, then upload or build each syllabus."
              action={
                activeCourses.length > 0 && (
                  <Button size="sm" onClick={openCreateSubject}>Add Subject</Button>
                )
              }
            />
          ) : (
            <Table caption="Subjects" columns={subjectColumns} rows={subjects} />
          )}
        </div>
      </Card>

      {/* Course modal */}
      <Modal
        open={Boolean(courseModal)}
        onClose={() => setCourseModal(null)}
        title={courseModal?.mode === 'edit' ? 'Edit Course' : 'Add Course'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCourseModal(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="course-form"
              loading={createCourse.isPending || updateCourse.isPending}
            >
              Save Course
            </Button>
          </>
        }
      >
        <form id="course-form" onSubmit={handleSaveCourse} className="space-y-4">
          <Input
            label="Course name"
            required
            placeholder="e.g. Class 11"
            hint="2–60 characters, must include at least one letter."
            value={courseName}
            onChange={(e) => setCourseName(e.target.value)}
          />
          <Input
            label="Stream"
            placeholder="e.g. Science (optional)"
            value={courseStream}
            onChange={(e) => setCourseStream(e.target.value)}
          />
          <Select
            label="Medium"
            required
            value={courseMedium}
            onChange={(e) => setCourseMedium(e.target.value)}
            options={MEDIUM_OPTIONS}
          />
        </form>
      </Modal>

      {/* Subject modal */}
      <Modal
        open={Boolean(subjectModal)}
        onClose={() => setSubjectModal(null)}
        title={subjectModal?.mode === 'edit' ? 'Edit Subject' : 'Add Subject'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setSubjectModal(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="subject-form"
              loading={createSubject.isPending || updateSubject.isPending}
            >
              Save Subject
            </Button>
          </>
        }
      >
        <form id="subject-form" onSubmit={handleSaveSubject} className="space-y-4">
          {subjectModal?.mode === 'create' && (
            <Select
              label="Course"
              required
              value={subjectCourseId}
              onChange={(e) => setSubjectCourseId(e.target.value)}
              options={activeCourses.map((c) => ({
                value: c.id,
                label: formatCourseLabel(c),
              }))}
            />
          )}
          <Input
            label="Subject name"
            required
            placeholder="e.g. Physics"
            hint="2–60 characters. Manage units and topics from the Syllabus button."
            value={subjectName}
            onChange={(e) => setSubjectName(e.target.value)}
          />
        </form>
      </Modal>

      {/* Archive / Restore confirmation modal */}
      <Modal
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        title={
          archiveTarget?.item.status === 'active'
            ? `Archive ${archiveTarget.kind}?`
            : `Restore ${archiveTarget?.kind}?`
        }
        description={
          archiveTarget?.item.status === 'active'
            ? 'Archived records cannot be used in new records. Archiving is blocked if currently in use.'
            : 'This record will become active for selection again.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setArchiveTarget(null)}>
              Cancel
            </Button>
            <Button
              variant={archiveTarget?.item.status === 'active' ? 'danger' : 'primary'}
              loading={updateCourse.isPending || updateSubject.isPending}
              onClick={handleConfirmArchive}
            >
              {archiveTarget?.item.status === 'active' ? 'Archive' : 'Restore'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Item: <strong className="text-text">{archiveTarget?.item.name}</strong>
        </p>
      </Modal>
    </div>
  );
}
