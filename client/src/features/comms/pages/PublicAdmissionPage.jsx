import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, UserPlus } from 'lucide-react';
import { Button, Card, Input, Select, Textarea } from '../../../components/ui/index.js';
import { AuthCardLayout } from '../../auth/components/AuthCardLayout.jsx';
import {
  usePublicCoursesQuery,
  useSubmitPublicTicketMutation,
} from '../api/useComms.js';

export default function PublicAdmissionPage() {
  const { data: courses = [], isLoading: loadingCourses } = usePublicCoursesQuery();
  const mut = useSubmitPublicTicketMutation();

  const [studentName, setStudentName] = useState('');
  const [studentDob, setStudentDob] = useState('');
  const [studentGender, setStudentGender] = useState('');
  const [studentPhone, setStudentPhone] = useState('');
  const [studentEmail, setStudentEmail] = useState('');
  const [studentAddress, setStudentAddress] = useState('');

  const [parentName, setParentName] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [parentEmail, setParentEmail] = useState('');
  const [parentRelation, setParentRelation] = useState('Parent');

  const [courseId, setCourseId] = useState('');
  const [message, setMessage] = useState('');
  const [consentGiven, setConsentGiven] = useState(false);
  const [website, setWebsite] = useState(''); // spam honeypot
  const [errorMsg, setErrorMsg] = useState('');
  const [result, setResult] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (!consentGiven) {
      setErrorMsg('Guardian consent is required before submitting.');
      return;
    }
    try {
      const data = await mut.mutateAsync({
        kind: 'admission',
        message: message || undefined,
        website,
        admissionData: {
          student: {
            name: studentName,
            dob: studentDob || undefined,
            gender: studentGender || undefined,
            phone: studentPhone || undefined,
            email: studentEmail || '',
            address: studentAddress || undefined,
          },
          parent: {
            name: parentName,
            phone: parentPhone,
            email: parentEmail || '',
            relation: parentRelation || undefined,
          },
          courseId,
          consentGiven: true,
        },
      });
      setResult(data);
    } catch (err) {
      setErrorMsg(err?.message || 'Could not submit admission request.');
    }
  };

  return (
    <AuthCardLayout
      title="Online Admission Request"
      subtitle="No documents required now. Our team will review your request and confirm enrolment."
      footer={
        <div className="flex flex-wrap items-center justify-center gap-4 text-sm">
          <Link to="/inquiry" className="font-medium text-primary hover:underline">
            General Inquiry
          </Link>
          <Link to="/login" className="font-medium text-muted hover:text-text">
            Back to Sign in
          </Link>
        </div>
      }
    >
      {result ? (
        <Card className="border-primary/30 bg-primary/8 space-y-2 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-primary" aria-hidden="true" />
          <p className="font-heading text-base font-semibold text-text">Admission Request Submitted</p>
          <p className="text-sm text-muted">
            Reference number: <strong className="text-text">{result.refNo}</strong>
          </p>
          <p className="text-xs text-muted">{result.message}</p>
        </Card>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMsg && (
            <p role="alert" className="rounded-input border border-danger/40 bg-danger/8 px-3 py-2 text-sm text-danger">
              {errorMsg}
            </p>
          )}

          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Student Details</p>
            <Input label="Student Full Name" required value={studentName} onChange={(e) => setStudentName(e.target.value)} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Date of Birth" type="date" value={studentDob} onChange={(e) => setStudentDob(e.target.value)} />
              <Select
                label="Gender"
                value={studentGender}
                onChange={(e) => setStudentGender(e.target.value)}
                options={[
                  { value: '', label: 'Select (optional)' },
                  { value: 'female', label: 'Female' },
                  { value: 'male', label: 'Male' },
                  { value: 'other', label: 'Other' },
                ]}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Student Phone" value={studentPhone} onChange={(e) => setStudentPhone(e.target.value)} placeholder="Optional" />
              <Input label="Student Email" type="email" value={studentEmail} onChange={(e) => setStudentEmail(e.target.value)} placeholder="Optional" />
            </div>
            <Input label="Address" value={studentAddress} onChange={(e) => setStudentAddress(e.target.value)} placeholder="Optional" />
          </div>

          <div className="space-y-3 border-t border-border pt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Parent / Guardian Details</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Parent Full Name" required value={parentName} onChange={(e) => setParentName(e.target.value)} />
              <Input label="Relation" value={parentRelation} onChange={(e) => setParentRelation(e.target.value)} placeholder="Father / Mother / Guardian" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Parent Phone" required value={parentPhone} onChange={(e) => setParentPhone(e.target.value)} />
              <Input label="Parent Email" type="email" value={parentEmail} onChange={(e) => setParentEmail(e.target.value)} placeholder="Recommended" />
            </div>
          </div>

          <div className="space-y-3 border-t border-border pt-3">
            <Select
              label="Preferred Course"
              required
              disabled={loadingCourses}
              value={courseId}
              onChange={(e) => setCourseId(e.target.value)}
              options={[
                { value: '', label: loadingCourses ? 'Loading courses...' : 'Choose a course' },
                ...courses.map((c) => ({
                  value: c.id,
                  label: [c.name, c.stream, c.medium].filter(Boolean).join(' · '),
                })),
              ]}
            />
            <Textarea
              label="Notes (optional)"
              rows={2}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Preferred batch timing or questions..."
            />
            <label className="flex items-start gap-2.5 text-sm text-text cursor-pointer">
              <input
                type="checkbox"
                className="mt-1"
                checked={consentGiven}
                onChange={(e) => setConsentGiven(e.target.checked)}
              />
              <span>
                I am the parent/legal guardian and consent to LearnNest storing these details to
                review admission and create student/parent accounts if approved.
              </span>
            </label>
          </div>

          {/* Spam honeypot */}
          <div className="hidden" aria-hidden="true">
            <label htmlFor="adm-website">Website</label>
            <input
              id="adm-website"
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </div>

          <Button type="submit" className="w-full" leftIcon={UserPlus} loading={mut.isPending}>
            Submit Admission Request
          </Button>
        </form>
      )}
    </AuthCardLayout>
  );
}
