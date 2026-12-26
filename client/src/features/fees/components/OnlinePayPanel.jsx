import { useState } from 'react';
import { CreditCard } from 'lucide-react';
import { Button, Card, Input, useToast } from '../../../components/ui/index.js';
import { formatPaise } from '../../../lib/formatters.js';
import {
  useCreateRazorpayOrderMutation,
  useVerifyRazorpayPaymentMutation,
} from '../api/useFees.js';
import { loadRazorpayScript } from '../utils/loadRazorpay.js';
import { paiseToInputString, parseRupeesToPaise } from '../utils/moneyInput.js';

export function OnlinePayPanel({ studentId, studentName = '', openInvoices = [] }) {
  const { toast } = useToast();
  const createOrder = useCreateRazorpayOrderMutation();
  const verifyPay = useVerifyRazorpayPaymentMutation();

  const [selectedIds, setSelectedIds] = useState([]);
  const [amountRupees, setAmountRupees] = useState('');
  const [opening, setOpening] = useState(false);

  if (!openInvoices.length || !studentId) return null;

  const activeSelected = openInvoices.filter((inv) => selectedIds.includes(inv.id));
  const maxPayable = activeSelected.reduce((sum, inv) => sum + inv.totalDue, 0);

  const toggleInvoice = (inv) => {
    setSelectedIds((prev) => {
      const next = prev.includes(inv.id)
        ? prev.filter((id) => id !== inv.id)
        : [...prev, inv.id];
      const nextMax = openInvoices
        .filter((i) => next.includes(i.id))
        .reduce((s, i) => s + i.totalDue, 0);
      setAmountRupees(nextMax > 0 ? paiseToInputString(nextMax) : '');
      return next;
    });
  };

  const handlePayOnline = async () => {
    if (!activeSelected.length) {
      toast({ tone: 'error', title: 'Select at least one invoice to pay.' });
      return;
    }
    const amount = parseRupeesToPaise(amountRupees);
    if (!amount || amount < 100) {
      toast({ tone: 'error', title: 'Minimum online payment is ₹1.00 (max 2 decimals).' });
      return;
    }
    if (amount > maxPayable) {
      toast({
        tone: 'error',
        title: 'Amount exceeds due balance',
        message: `Maximum payable for selected invoices is ${formatPaise(maxPayable)}.`,
      });
      return;
    }

    setOpening(true);
    try {
      const loaded = await loadRazorpayScript();
      if (!loaded) {
        toast({ tone: 'error', title: 'Could not load Razorpay Checkout. Check your connection.' });
        return;
      }

      const { order } = await createOrder.mutateAsync({
        studentId,
        invoiceIds: activeSelected.map((i) => i.id),
        amount,
      });

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: 'LearnNest Tuition',
        description: `Fee payment${studentName ? ` for ${studentName}` : ''}`,
        order_id: order.orderId,
        handler: async (response) => {
          try {
            const res = await verifyPay.mutateAsync({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            setSelectedIds([]);
            setAmountRupees('');
            toast({
              tone: 'success',
              title: `Payment received (${res.payment.receiptNo})`,
              message: `${formatPaise(res.payment.amount)} confirmed.`,
            });
          } catch (err) {
            toast({
              tone: 'warning',
              title: 'Verification pending',
              message: err?.message || 'Click Check Status below to confirm your payment.',
            });
          }
        },
        modal: {
          ondismiss: () => {
            toast({
              tone: 'info',
              title: 'Checkout closed',
              message: 'If money was deducted, click Check Status in Payment History.',
            });
          },
        },
      });
      rzp.open();
    } catch (err) {
      toast({ tone: 'error', title: 'Could not start online payment', message: err?.message });
    } finally {
      setOpening(false);
    }
  };

  return (
    <Card
      title="Pay Online (Test Mode)"
      description="Select one or more due invoices. Partial payments from ₹1.00 are allowed."
    >
      <div className="space-y-3">
        <ul className="space-y-2 text-sm">
          {openInvoices.map((inv) => {
            const checked = selectedIds.includes(inv.id);
            return (
              <li key={inv.id}>
                <label className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg/50 p-3 cursor-pointer">
                  <span className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary"
                      checked={checked}
                      onChange={() => toggleInvoice(inv)}
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold text-text">
                        #{inv.instalmentNo} {inv.label} ({inv.batchName})
                      </span>
                      <span className="block text-xs text-muted">Due {inv.dueDate}</span>
                    </span>
                  </span>
                  <strong className="text-danger">{formatPaise(inv.totalDue)}</strong>
                </label>
              </li>
            );
          })}
        </ul>

        <div className="flex flex-wrap items-end gap-3 pt-1">
          <div className="w-full sm:w-56">
            <Input
              label="Amount to pay (₹)"
              placeholder={maxPayable > 0 ? paiseToInputString(maxPayable) : 'Min 1.00'}
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
            />
          </div>
          <Button
            leftIcon={CreditCard}
            disabled={!activeSelected.length}
            loading={opening || createOrder.isPending || verifyPay.isPending}
            onClick={handlePayOnline}
          >
            Pay Online
          </Button>
        </div>
      </div>
    </Card>
  );
}
