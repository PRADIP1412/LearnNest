import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import {
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import { useSettingsQuery, useUpdateSettingsMutation } from '../api/useComms.js';

export default function AdminSettingsPage() {
  const { toast } = useToast();
  const { data: settings, isLoading, isError, error, refetch } = useSettingsQuery();
  const updateMut = useUpdateSettingsMutation();

  const [instituteName, setInstituteName] = useState('');
  const [academicYear, setAcademicYear] = useState('');
  const [lowAttendancePercent, setLowAttendancePercent] = useState(75);
  const [lowAttendanceMinClasses, setLowAttendanceMinClasses] = useState(5);
  const [dailyQuizDurationMin, setDailyQuizDurationMin] = useState(10);
  const [dailyEmailCap, setDailyEmailCap] = useState(250);
  const [passwordResetEmailReserve, setPasswordResetEmailReserve] = useState(30);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiDailyLimit, setAiDailyLimit] = useState(50);
  const [aiChatStudentDailyLimit, setAiChatStudentDailyLimit] = useState(20);
  const [aiChatGlobalDailyLimit, setAiChatGlobalDailyLimit] = useState(200);
  const [aiQuestionGenDailyLimit, setAiQuestionGenDailyLimit] = useState(20);

  useEffect(() => {
    if (!settings) return;
    setInstituteName(settings.instituteName || '');
    setAcademicYear(settings.academicYear || '');
    setLowAttendancePercent(settings.lowAttendancePercent ?? 75);
    setLowAttendanceMinClasses(settings.lowAttendanceMinClasses ?? 5);
    setDailyQuizDurationMin(settings.dailyQuizDurationMin ?? 10);
    setDailyEmailCap(settings.dailyEmailCap ?? 250);
    setPasswordResetEmailReserve(settings.passwordResetEmailReserve ?? 30);
    setAiEnabled(Boolean(settings.aiEnabled));
    setAiDailyLimit(settings.aiDailyLimit ?? 50);
    setAiChatStudentDailyLimit(settings.aiChatStudentDailyLimit ?? 20);
    setAiChatGlobalDailyLimit(settings.aiChatGlobalDailyLimit ?? 200);
    setAiQuestionGenDailyLimit(settings.aiQuestionGenDailyLimit ?? 20);
  }, [settings]);

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      await updateMut.mutateAsync({
        instituteName,
        academicYear,
        lowAttendancePercent: Number(lowAttendancePercent),
        lowAttendanceMinClasses: Number(lowAttendanceMinClasses),
        dailyQuizDurationMin: Number(dailyQuizDurationMin),
        dailyEmailCap: Number(dailyEmailCap),
        passwordResetEmailReserve: Number(passwordResetEmailReserve),
        aiEnabled: Boolean(aiEnabled),
        aiDailyLimit: Number(aiDailyLimit),
        aiChatStudentDailyLimit: Number(aiChatStudentDailyLimit),
        aiChatGlobalDailyLimit: Number(aiChatGlobalDailyLimit),
        aiQuestionGenDailyLimit: Number(aiQuestionGenDailyLimit),
      });
      toast({ tone: 'success', title: 'Settings saved', message: 'Institute settings updated.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not save settings.' });
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-64 rounded-card" />
      </div>
    );
  }
  if (isError) {
    return <ErrorState title="Could not load settings" message={error?.message} onRetry={refetch} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Institute Settings"
        description="Configure email limits, password-reset reserve, attendance alerts, and daily quiz defaults."
      />

      <Card className="max-w-2xl">
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Institute Name"
              required
              value={instituteName}
              onChange={(e) => setInstituteName(e.target.value)}
            />
            <Input
              label="Academic Year"
              required
              value={academicYear}
              onChange={(e) => setAcademicYear(e.target.value)}
            />
          </div>

          <div className="border-t border-border pt-4 space-y-3">
            <p className="text-sm font-semibold text-text">Email Quota & Security Reserve</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Daily Email Cap"
                type="number"
                min={1}
                max={10000}
                value={dailyEmailCap}
                onChange={(e) => setDailyEmailCap(e.target.value)}
              />
              <Input
                label="Password Reset Reserve"
                type="number"
                min={0}
                max={1000}
                value={passwordResetEmailReserve}
                onChange={(e) => setPasswordResetEmailReserve(e.target.value)}
              />
            </div>
            <p className="text-xs text-muted">
              Regular alerts stop at{' '}
              <strong>{Math.max(0, Number(dailyEmailCap) - Number(passwordResetEmailReserve))}</strong>{' '}
              emails/day, reserving <strong>{passwordResetEmailReserve}</strong> slots exclusively for
              password resets and security mail.
            </p>
          </div>

          <div className="border-t border-border pt-4 space-y-3">
            <p className="text-sm font-semibold text-text">Attendance & Quiz Defaults</p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Input
                label="Low Attendance (%)"
                type="number"
                min={1}
                max={100}
                value={lowAttendancePercent}
                onChange={(e) => setLowAttendancePercent(e.target.value)}
              />
              <Input
                label="Min Classes for Alert"
                type="number"
                min={1}
                max={100}
                value={lowAttendanceMinClasses}
                onChange={(e) => setLowAttendanceMinClasses(e.target.value)}
              />
              <Input
                label="Daily Quiz Duration (min)"
                type="number"
                min={1}
                max={120}
                value={dailyQuizDurationMin}
                onChange={(e) => setDailyQuizDurationMin(e.target.value)}
              />
            </div>
            <p className="text-xs text-muted">
              Changing the attendance threshold takes effect on the next attendance update without
              triggering an alert burst.
            </p>
          </div>

          <div className="border-t border-border pt-4 space-y-3">
            <p className="text-sm font-semibold text-text">AI Features (Off by Default)</p>
            <p className="rounded-input border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-text">
              LearnNest teaches Std 1–12. Under Google&rsquo;s terms, AI features are{' '}
              <strong>not for school students</strong> and remain off by default. When off, nothing
              is sent to Gemini (including syllabus extraction); manual entry still works. When on,
              student AI chat is strictly gated to learners aged 18+.
            </p>
            <label className="flex items-center gap-2.5 text-sm text-text cursor-pointer">
              <input
                type="checkbox"
                checked={aiEnabled}
                onChange={(e) => setAiEnabled(e.target.checked)}
              />
              <span>Enable AI features (syllabus extraction, 18+ tutor chat, question drafts)</span>
            </label>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Input
                label="Syllabus AI / day"
                type="number"
                min={1}
                max={1000}
                value={aiDailyLimit}
                onChange={(e) => setAiDailyLimit(e.target.value)}
              />
              <Input
                label="Student Chat / day"
                type="number"
                min={1}
                max={500}
                value={aiChatStudentDailyLimit}
                onChange={(e) => setAiChatStudentDailyLimit(e.target.value)}
              />
              <Input
                label="Global Chat / day"
                type="number"
                min={1}
                max={10000}
                value={aiChatGlobalDailyLimit}
                onChange={(e) => setAiChatGlobalDailyLimit(e.target.value)}
              />
              <Input
                label="Question Drafts / day"
                type="number"
                min={1}
                max={1000}
                value={aiQuestionGenDailyLimit}
                onChange={(e) => setAiQuestionGenDailyLimit(e.target.value)}
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <Button type="submit" leftIcon={Save} loading={updateMut.isPending}>
              Save Settings
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
