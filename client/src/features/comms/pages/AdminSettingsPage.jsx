import { useEffect, useState } from 'react';
import { Database, ExternalLink, Save, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Skeleton,
  Textarea,
  useToast,
} from '../../../components/ui/index.js';
import { apiClient } from '../../../lib/axios.js';
import { useSettingsQuery, useUpdateSettingsMutation } from '../api/useComms.js';

export default function AdminSettingsPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: settings, isLoading, isError, error, refetch } = useSettingsQuery();
  const updateMut = useUpdateSettingsMutation();

  const [instituteName, setInstituteName] = useState('');
  const [logo, setLogo] = useState(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const [address, setAddress] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [websiteTagline, setWebsiteTagline] = useState('');
  const [aboutText, setAboutText] = useState('');
  const [timingsText, setTimingsText] = useState('');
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
    setLogo(settings.logo || null);
    setAddress(settings.address || '');
    setContactPhone(settings.contactPhone || '');
    setContactEmail(settings.contactEmail || '');
    setWebsiteTagline(settings.websiteTagline || '');
    setAboutText(settings.aboutText || '');
    setTimingsText(settings.timingsText || '');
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

  const handleLogoUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      toast({ tone: 'error', title: 'Logo must be a PNG or JPG image.' });
      e.target.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast({ tone: 'error', title: 'Logo must be 2 MB or smaller.' });
      e.target.value = '';
      return;
    }
    setLogoUploading(true);
    try {
      const signRes = await apiClient.post('/uploads/sign', {
        purpose: 'institute_logo',
        mimeType: file.type,
        size: file.size,
      });
      const sign = signRes.data;
      const fd = new FormData();
      fd.append('file', file);
      fd.append('api_key', sign.apiKey);
      fd.append('timestamp', String(sign.timestamp));
      fd.append('signature', sign.signature);
      fd.append('folder', sign.folder);
      fd.append('public_id', sign.publicId);
      const upRes = await axios.post(sign.uploadUrl, fd);
      const publicId = upRes.data?.public_id || sign.fullPublicId;
      const saved = await updateMut.mutateAsync({ logo: { publicId } });
      setLogo(saved?.logo || null);
      qc.invalidateQueries({ queryKey: ['public', 'site'] });
      toast({ tone: 'success', title: 'Logo updated' });
    } catch (err) {
      toast({ tone: 'error', title: 'Logo upload failed', message: err?.message });
    } finally {
      setLogoUploading(false);
      e.target.value = '';
    }
  };

  const handleRemoveLogo = async () => {
    try {
      await updateMut.mutateAsync({ logo: null });
      setLogo(null);
      qc.invalidateQueries({ queryKey: ['public', 'site'] });
      toast({ tone: 'success', title: 'Logo removed' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not remove logo.' });
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      await updateMut.mutateAsync({
        instituteName,
        address,
        contactPhone,
        contactEmail,
        websiteTagline,
        aboutText,
        timingsText,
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
      qc.invalidateQueries({ queryKey: ['public', 'site'] });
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
        description="Configure branding, public website, email limits, attendance alerts, and daily quiz defaults."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              to="/admin/backups"
              className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:border-primary/50"
            >
              <Database className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Backups</span>
            </Link>
            <a
              href="/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-input border border-border bg-surface px-3 text-sm font-medium text-text hover:border-primary/50"
            >
              <ExternalLink className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Preview Website</span>
            </a>
          </div>
        }
      />

      <Card className="w-full max-w-2xl">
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

          <div className="space-y-2 rounded-input border border-border bg-bg/40 p-3.5">
            <p className="text-sm font-semibold text-text">Institute Logo (PNG or JPG, max 2 MB)</p>
            <div className="flex flex-wrap items-center gap-3">
              {logo?.url && (
                <img
                  src={logo.url}
                  alt="Institute logo"
                  className="h-12 w-12 rounded-input border border-border bg-surface object-contain"
                />
              )}
              <input
                type="file"
                accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                disabled={logoUploading}
                onChange={handleLogoUpload}
                className="block w-full min-w-0 max-w-xs text-sm text-text file:mr-3 file:rounded-input file:border file:border-border file:bg-surface file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-text"
              />
              {logo?.url && (
                <Button size="sm" variant="ghost" leftIcon={Trash2} className="text-danger hover:bg-danger/10" onClick={handleRemoveLogo}>
                  Remove
                </Button>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Contact Phone"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="+91 98765 43210"
            />
            <Input
              label="Contact Email"
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="office@example.com"
            />
          </div>
          <Input
            label="Address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Street, area, city"
          />
          <Input
            label="Website Tagline"
            value={websiteTagline}
            onChange={(e) => setWebsiteTagline(e.target.value)}
            placeholder="Short plain-text summary shown on the landing page"
          />
          <Textarea
            label="About (Plain text)"
            rows={3}
            value={aboutText}
            onChange={(e) => setAboutText(e.target.value)}
            placeholder="Plain text shown on the public landing page (no HTML)."
          />
          <Textarea
            label="Timings (Plain text)"
            rows={2}
            value={timingsText}
            onChange={(e) => setTimingsText(e.target.value)}
            placeholder="e.g. Mon–Sat, 7:00 AM – 8:00 PM"
          />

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
