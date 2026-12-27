import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Send } from 'lucide-react';
import { Button, Card, Input, Textarea } from '../../../components/ui/index.js';
import { AuthCardLayout } from '../../auth/components/AuthCardLayout.jsx';
import { useSubmitPublicTicketMutation } from '../api/useComms.js';

export default function PublicInquiryPage() {
  const mut = useSubmitPublicTicketMutation();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState(''); // spam honeypot
  const [result, setResult] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    try {
      const data = await mut.mutateAsync({
        kind: 'inquiry',
        name,
        email: email || '',
        phone,
        subject,
        message,
        website,
      });
      setResult(data);
    } catch (err) {
      setErrorMsg(err?.message || 'Could not submit inquiry. Please try again.');
    }
  };

  return (
    <AuthCardLayout
      title="Contact & Inquiry"
      subtitle="Have a question about batches, timings, or fees? Send us a message."
      footer={
        <div className="flex flex-wrap items-center justify-center gap-4 text-sm">
          <Link to="/admission" className="font-medium text-primary hover:underline">
            Online Admission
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
          <p className="font-heading text-base font-semibold text-text">Inquiry Received</p>
          <p className="text-sm text-muted">
            Reference number: <strong className="text-text">{result.refNo}</strong>
          </p>
          <p className="text-xs text-muted">{result.message}</p>
        </Card>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3.5">
          {errorMsg && (
            <p role="alert" className="rounded-input border border-danger/40 bg-danger/8 px-3 py-2 text-sm text-danger">
              {errorMsg}
            </p>
          )}
          <Input
            label="Full Name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Optional"
            />
            <Input
              label="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Optional"
            />
          </div>
          <Input
            label="Subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. Batch timings for BCA Sem 6"
          />
          <Textarea
            label="Message"
            required
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="How can we help you?"
          />

          {/* Spam honeypot — hidden from humans */}
          <div className="hidden" aria-hidden="true">
            <label htmlFor="inq-website">Website</label>
            <input
              id="inq-website"
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </div>

          <Button type="submit" className="w-full" leftIcon={Send} loading={mut.isPending}>
            Send Inquiry
          </Button>
        </form>
      )}
    </AuthCardLayout>
  );
}
