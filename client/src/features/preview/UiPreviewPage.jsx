import { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BookOpen,
  CheckCircle2,
  Clock,
  FileCheck,
  IndianRupee,
  PanelRightOpen,
  Search,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  DatePicker,
  Drawer,
  EmptyState,
  ErrorState,
  FileUpload,
  Input,
  Modal,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  StatCard,
  Table,
  Tabs,
  Textarea,
  Toast,
  useToast,
} from '../../components/ui/index.js';
import { formatPaise, formatISTDate } from '../../lib/formatters.js';

const PREVIEW_TABS = [
  { value: 'overview', label: 'Controls & Cards', icon: Sparkles },
  { value: 'data', label: 'Data & Tables', icon: BookOpen, count: 3 },
  { value: 'states', label: 'Feedback & States', icon: Bell },
];

const PREVIEW_ROWS = [
  {
    id: 'row-1',
    item: 'Sample Batch Alpha',
    date: '2026-12-25',
    feePaise: 1200000,
    status: 'active',
  },
  {
    id: 'row-2',
    item: 'Sample Batch Beta',
    date: '2026-12-28',
    feePaise: 850000,
    status: 'pending',
  },
  {
    id: 'row-3',
    item: 'Sample Batch Gamma',
    date: '2027-01-05',
    feePaise: 450000,
    status: 'closed',
  },
];

const STATUS_BADGE = {
  active: { label: 'Active', variant: 'success', icon: CheckCircle2 },
  pending: { label: 'Pending', variant: 'accent', icon: Clock },
  closed: { label: 'Closed', variant: 'danger', icon: XCircle },
};

export default function UiPreviewPage() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState('overview');
  const [modalOpen, setModalOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedDate, setSelectedDate] = useState('2026-12-25');
  const [saving, setSaving] = useState(false);
  const [subject, setSubject] = useState('physics');

  const triggerLoadingDemo = () => {
    setSaving(true);
    setTimeout(() => {
      setSaving(false);
      toast({
        tone: 'success',
        title: 'Preview action complete',
        message: 'Disabled state and toast notification verified.',
      });
    }, 900);
  };

  const columns = [
    { key: 'item', label: 'Name' },
    {
      key: 'date',
      label: 'Start Date (IST)',
      render: (row) => formatISTDate(row.date),
    },
    {
      key: 'feePaise',
      label: 'Fee',
      align: 'right',
      render: (row) => (
        <span className="font-medium tabular-nums">
          {formatPaise(row.feePaise, { hideZeroDecimals: true })}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (row) => {
        const meta = STATUS_BADGE[row.status];
        return (
          <Badge variant={meta.variant} icon={meta.icon}>
            {meta.label}
          </Badge>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="UI Component Preview"
        description="Temporary showcase for all 20 shared LearnNest components using Calm Study Desk design tokens only."
        badge={<Badge variant="accent">Temporary · /ui-preview</Badge>}
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={PanelRightOpen}
              onClick={() => setDrawerOpen(true)}
            >
              Open Drawer
            </Button>
            <Button size="sm" onClick={() => setModalOpen(true)}>
              Open Modal
            </Button>
          </>
        }
      />

      <Tabs
        items={PREVIEW_TABS}
        value={activeTab}
        onChange={setActiveTab}
        ariaLabel="UI preview categories"
      />

      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* StatCard */}
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Total Seats"
              value="120"
              hint="StatCard · primary"
              icon={Users}
              tone="primary"
            />
            <StatCard
              label="Sample Fee"
              value={formatPaise(1500000, { hideZeroDecimals: true })}
              hint="StatCard · success"
              icon={IndianRupee}
              tone="success"
            />
            <StatCard
              label="Pending Review"
              value="8"
              hint="StatCard · accent"
              icon={Clock}
              tone="accent"
            />
            <StatCard
              label="Overdue Items"
              value="2"
              hint="StatCard · danger"
              icon={AlertTriangle}
              tone="danger"
            />
          </section>

          {/* Buttons, Badges, Avatars */}
          <Card
            title="Buttons, Badges & Avatars"
            description="Every status pairs text and an icon rather than relying on colour alone."
          >
            <div className="space-y-5">
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" loading={saving} onClick={triggerLoadingDemo}>
                  Primary Action
                </Button>
                <Button variant="secondary">Secondary</Button>
                <Button variant="outline">Outline</Button>
                <Button variant="accent">Accent</Button>
                <Button variant="danger">Danger</Button>
                <Button variant="ghost">Ghost</Button>
                <Button variant="primary" disabled>
                  Disabled
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="neutral">Neutral</Badge>
                <Badge variant="primary" icon={Sparkles}>
                  In Progress
                </Badge>
                <Badge variant="success" icon={CheckCircle2}>
                  Completed
                </Badge>
                <Badge variant="accent" icon={Clock}>
                  Due Soon
                </Badge>
                <Badge variant="danger" icon={XCircle}>
                  Overdue
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Avatar name="Aarav Patel" size="sm" />
                <Avatar name="Meera Shah" size="md" />
                <Avatar name="Rohan Desai" size="lg" />
              </div>
            </div>
          </Card>

          {/* Form Controls */}
          <Card
            title="Form Controls"
            description="Input, Select, Textarea, DatePicker, and FileUpload with visible labels and validation states."
            footer={
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="secondary" size="sm">
                  Cancel
                </Button>
                <Button
                  size="sm"
                  loading={saving}
                  leftIcon={FileCheck}
                  onClick={triggerLoadingDemo}
                >
                  Save Preview
                </Button>
              </div>
            }
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Search Query"
                placeholder="Search by name or ID..."
                leftIcon={Search}
                hint="Debounced by 300ms in feature pages."
              />
              <Input
                label="Email Address"
                type="email"
                defaultValue="invalid-email"
                error="Enter a valid email address."
              />
              <Select
                label="Subject"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                options={[
                  { value: 'physics', label: 'Physics' },
                  { value: 'chemistry', label: 'Chemistry' },
                  { value: 'maths', label: 'Mathematics' },
                ]}
              />
              <DatePicker
                label="Target Date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                hint="Stored as YYYY-MM-DD (IST)."
              />
              <div className="sm:col-span-2">
                <Textarea
                  label="Notes"
                  placeholder="Write a short remark..."
                  rows={3}
                />
              </div>
              <div className="sm:col-span-2">
                <FileUpload
                  label="Attachment Upload"
                  accept=".pdf,.png,.jpg"
                  maxSizeMb={5}
                  hint="PDF, PNG, or JPG"
                />
              </div>
            </div>
          </Card>
        </div>
      )}

      {activeTab === 'data' && (
        <div className="space-y-4">
          <Table
            caption="Component preview sample table"
            columns={columns}
            rows={PREVIEW_ROWS}
          />
          <Pagination
            page={page}
            totalPages={4}
            total={72}
            onPageChange={setPage}
          />
        </div>
      )}

      {activeTab === 'states' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Toast Notifications" description="Trigger live toasts or inspect static variants.">
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    toast({ tone: 'success', title: 'Saved', message: 'Changes applied.' })
                  }
                >
                  Success Toast
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    toast({ tone: 'error', title: 'Failed', message: 'Could not save.' })
                  }
                >
                  Error Toast
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    toast({ tone: 'warning', title: 'Warning', message: 'Check deadline.' })
                  }
                >
                  Warning Toast
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    toast({ tone: 'info', title: 'Info', message: 'Update available.' })
                  }
                >
                  Info Toast
                </Button>
              </div>
              <Toast tone="info" title="Inline preview" message="Calm Study Desk alert styling." />
            </div>
          </Card>

          <Card title="Skeleton Loading">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <Skeleton className="h-10 w-10 rounded-full shrink-0" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-1/2" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
              <Skeleton lines={4} />
            </div>
          </Card>

          <EmptyState
            title="No assignments yet"
            description="When assignments are created, they will appear here for students and parents."
            action={
              <Button size="sm" onClick={() => setModalOpen(true)}>
                Trigger Action
              </Button>
            }
          />

          <ErrorState
            title="Failed to load summary"
            message="Network request timed out while contacting the API."
            onRetry={() =>
              toast({ tone: 'info', title: 'Retried', message: 'Retry handler triggered.' })
            }
          />
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Confirm preview action"
        description="Modals support Escape key dismissal, backdrop click, and accessible labelling."
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setModalOpen(false);
                toast({ tone: 'success', title: 'Confirmed', message: 'Modal action confirmed.' });
              }}
            >
              Confirm
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          Destructive actions throughout LearnNest will use this confirmation pattern
          before calling the server.
        </p>
      </Modal>

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Details Drawer"
        footer={
          <Button className="w-full" variant="secondary" onClick={() => setDrawerOpen(false)}>
            Close Drawer
          </Button>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-muted">
            Reusable slide-over drawer used for mobile navigation and contextual panels.
          </p>
          <Skeleton lines={3} />
        </div>
      </Drawer>
    </div>
  );
}
