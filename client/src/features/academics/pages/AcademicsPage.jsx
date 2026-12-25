import { useState } from 'react';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Edit3,
  Plus,
  RotateCcw,
  Trash2,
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
  useCoursesQuery,
  useCreateCourseMutation,
  useCreateSubjectMutation,
  useSubjectsQuery,
  useUpdateCourseMutation,
  useUpdateSubjectMutation,
} from '../api/useAcademics.js';

const TABS = [
  { value: 'courses', label: 'Courses' },
  { value: 'subjects', label: 'Subjects & Topics' },
];

export default function AcademicsPage() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState('courses');
  const [statusFilter, setStatusFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');

  const coursesQuery = useCoursesQuery({ limit: 100 });
  const subjectsQuery = useSubjectsQuery({
    limit: 100,
    courseId: courseFilter || undefined,
    status: statusFilter || undefined,
  });

  const createCourse = useCreateCourseMutation();
  const updateCourse = useUpdateCourseMutation();
  const createSubject = useCreateSubjectMutation();
  const updateSubject = useUpdateSubjectMutation();

  // Course modal state
  const [courseModal, setCourseModal] = useState(null); // null | { mode: 'create' | 'edit', item? }
  const [courseName, setCourseName] = useState('');
  const [courseStream, setCourseStream] = useState('');

  // Subject modal state
  const [subjectModal, setSubjectModal] = useState(null);
  const [subjectCourseId, setSubjectCourseId] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [topics, setTopics] = useState([]);
  const [newTopicName, setNewTopicName] = useState('');

  // Archive confirm modal
  const [archiveTarget, setArchiveTarget] = useState(null); // { kind: 'course'|'subject', item }

  const allCourses = coursesQuery.data?.courses || [];
  const activeCourses = allCourses.filter((c) => c.status === 'active');
  const filteredCourses = statusFilter
    ? allCourses.filter((c) => c.status === statusFilter)
    : allCourses;
  const subjects = subjectsQuery.data?.subjects || [];

  const openCreateCourse = () => {
    setCourseName('');
    setCourseStream('');
    setCourseModal({ mode: 'create' });
  };

  const openEditCourse = (item) => {
    setCourseName(item.name);
    setCourseStream(item.stream || '');
    setCourseModal({ mode: 'edit', item });
  };

  const handleSaveCourse = async (e) => {
    e.preventDefault();
    try {
      if (courseModal.mode === 'create') {
        await createCourse.mutateAsync({ name: courseName.trim(), stream: courseStream.trim() });
        toast({ tone: 'success', title: 'Course created' });
      } else {
        await updateCourse.mutateAsync({
          id: courseModal.item.id,
          name: courseName.trim(),
          stream: courseStream.trim(),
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
    setTopics([]);
    setNewTopicName('');
    setSubjectModal({ mode: 'create' });
  };

  const openEditSubject = (item) => {
    setSubjectCourseId(item.courseId);
    setSubjectName(item.name);
    setTopics((item.topics || []).map((t) => ({ ...t })));
    setNewTopicName('');
    setSubjectModal({ mode: 'edit', item });
  };

  const addTopicRow = () => {
    const cleanName = newTopicName.trim();
    if (!cleanName) return;
    setTopics((prev) => [...prev, { name: cleanName, order: prev.length }]);
    setNewTopicName('');
  };

  const handleSaveSubject = async (e) => {
    e.preventDefault();
    try {
      const normalizedTopics = topics
        .filter((t) => t.name.trim())
        .map((t, idx) => ({
          ...(t._id ? { _id: t._id } : {}),
          name: t.name.trim(),
          order: idx,
        }));

      if (subjectModal.mode === 'create') {
        await createSubject.mutateAsync({
          courseId: subjectCourseId,
          name: subjectName.trim(),
          topics: normalizedTopics,
        });
        toast({ tone: 'success', title: 'Subject created' });
      } else {
        await updateSubject.mutateAsync({
          id: subjectModal.item.id,
          name: subjectName.trim(),
          topics: normalizedTopics,
        });
        toast({ tone: 'success', title: 'Subject updated', message: 'Existing topic IDs preserved.' });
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
        <div className="flex justify-end gap-2">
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
    { key: 'name', label: 'Subject' },
    {
      key: 'course',
      label: 'Course',
      render: (s) =>
        s.course ? `${s.course.name}${s.course.stream ? ` · ${s.course.stream}` : ''}` : '—',
    },
    {
      key: 'topics',
      label: 'Topics',
      render: (s) => <span className="text-sm text-muted">{s.topics?.length || 0} topics</span>,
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
        <div className="flex justify-end gap-2">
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
        description="Manage courses, subjects, and stable chapter topics. Records in use are archived instead of deleted."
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

        <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-[200px_220px] sm:px-5">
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
                { value: '', label: 'All courses' },
                ...allCourses.map((c) => ({
                  value: c.id,
                  label: `${c.name}${c.stream ? ` · ${c.stream}` : ''}`,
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
              description="Add subjects and topics under an active course."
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
            value={courseName}
            onChange={(e) => setCourseName(e.target.value)}
          />
          <Input
            label="Stream"
            placeholder="e.g. Science (optional)"
            value={courseStream}
            onChange={(e) => setCourseStream(e.target.value)}
          />
        </form>
      </Modal>

      {/* Subject & Topics modal */}
      <Modal
        open={Boolean(subjectModal)}
        onClose={() => setSubjectModal(null)}
        title={subjectModal?.mode === 'edit' ? 'Edit Subject & Topics' : 'Add Subject'}
        size="lg"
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
                label: `${c.name}${c.stream ? ` · ${c.stream}` : ''}`,
              }))}
            />
          )}
          <Input
            label="Subject name"
            required
            placeholder="e.g. Physics"
            value={subjectName}
            onChange={(e) => setSubjectName(e.target.value)}
          />

          <div className="space-y-2.5">
            <p className="text-sm font-medium text-text">Topics (stable IDs preserved on edit)</p>
            <div className="flex gap-2">
              <Input
                aria-label="New topic name"
                placeholder="Add topic name..."
                value={newTopicName}
                onChange={(e) => setNewTopicName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addTopicRow();
                  }
                }}
              />
              <Button type="button" variant="secondary" onClick={addTopicRow}>
                Add
              </Button>
            </div>

            {topics.length > 0 && (
              <ul className="space-y-2 pt-1">
                {topics.map((topic, idx) => (
                  <li key={topic._id || `new-${idx}`} className="flex items-center gap-2">
                    <span className="w-6 text-xs text-muted text-right">{idx + 1}.</span>
                    <Input
                      aria-label={`Topic ${idx + 1}`}
                      value={topic.name}
                      onChange={(e) => {
                        const val = e.target.value;
                        setTopics((prev) =>
                          prev.map((t, i) => (i === idx ? { ...t, name: val } : t))
                        );
                      }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label="Remove topic"
                      className="text-danger hover:bg-danger/10"
                      onClick={() => setTopics((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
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
