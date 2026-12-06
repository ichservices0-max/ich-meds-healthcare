"use client";

import { useEffect, useState, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import api from '@/lib/api';

export default function CheckoutPage() {
  const params = useParams();
  const appointmentId = params?.appointmentId as string;
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);

  const [error, setError] = useState<string | null>(null);
  const [payuUrl, setPayuUrl] = useState<string>('https://secure.payu.in/_payment');
  const [payuFields, setPayuFields] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    if (!appointmentId) return;

    async function initPayment() {
      try {
        const res = await api.post('/payment/create-payment', { appointmentId });
        const response = res.data;

        if (response.success && response.fields) {
          if (response.paymentUrl) setPayuUrl(response.paymentUrl);
          setPayuFields(response.fields);
        } else {
          setError(response.error || 'Failed to initialize payment.');
        }
      } catch (err: any) {
        setError(err?.response?.data?.error || err.message || 'Payment initialization error.');
      }
    }

    initPayment();
  }, [appointmentId]);

  useEffect(() => {
    if (payuFields && formRef.current) {
      formRef.current.submit();
    }
  }, [payuFields]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-red-50">
        <div className="rounded-lg bg-white p-8 shadow-md text-center">
          <h1 className="mb-4 text-2xl font-bold text-red-800">Payment Error</h1>
          <p className="text-gray-700">{error}</p>
          <button
            onClick={() => router.back()}
            className="mt-4 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 transition"
          >
            Go Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50">
      <div className="text-center">
        <h2 className="text-xl font-semibold mb-2">Processing Payment...</h2>
        <p className="text-gray-500">Please wait while we redirect you to the secure payment gateway.</p>

        {payuFields && (
          <form
            ref={formRef}
            action={payuUrl}
            method="POST"
            className="hidden"
          >
            {Object.keys(payuFields).map((key) => (
              <input key={key} type="hidden" name={key} value={payuFields[key]} />
            ))}
          </form>
        )}
      </div>
    </div>
  );
}
