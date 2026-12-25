import { useState } from 'react';
import { Check, Copy, ShieldAlert } from 'lucide-react';
import { Button, Modal } from '../../../components/ui/index.js';

function CredentialRow({ label, username, password }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(`Username: ${username}\nPassword: ${password}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  return (
    <div className="rounded-input border border-border bg-bg p-3.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-text">{label}</p>
        <Button
          size="sm"
          variant="secondary"
          leftIcon={copied ? Check : Copy}
          onClick={handleCopy}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <div className="grid gap-1 text-sm">
        <p className="text-muted">
          Username: <span className="font-mono font-semibold text-text">{username}</span>
        </p>
        <p className="text-muted">
          Temporary password:{' '}
          <span className="font-mono font-semibold text-text select-all">{password}</span>
        </p>
      </div>
    </div>
  );
}

export function TempPasswordModal({ open, onClose, credentials = [] }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Temporary password — save now"
      description="This temporary password is shown only once and cannot be viewed again. Users must change it on first login."
      footer={
        <Button variant="primary" onClick={onClose}>
          I have saved it
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="flex items-start gap-2.5 rounded-input border border-accent/40 bg-accent/10 p-3 text-sm text-text">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <span>Share these credentials securely. If an email is on file, a copy is also sent by email.</span>
        </div>

        {credentials.map((cred) => (
          <CredentialRow
            key={cred.username}
            label={cred.label}
            username={cred.username}
            password={cred.password}
          />
        ))}
      </div>
    </Modal>
  );
}
