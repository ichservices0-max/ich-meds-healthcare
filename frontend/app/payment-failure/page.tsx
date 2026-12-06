"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import api from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";

function isValidJwtToken(token: unknown): token is string {
  return (
    typeof token === "string" &&
    token.split(".").length === 3 &&
    token.length > 20
  );
}

function removeStalePayUForms() {
  if (typeof document === "undefined") return;
  document
    .querySelectorAll('form[data-payu-checkout="true"]')
    .forEach((el) => el.remove());
}

function submitFreshPayUForm(
  paymentUrl: string,
  fields: Record<string, unknown>
) {
  removeStalePayUForms();
  const form = document.createElement("form");
  form.method = "POST";
  form.action = paymentUrl;
  form.setAttribute("data-payu-checkout", "true");
  Object.entries(fields).forEach(([name, value]) => {
    if (value === null || value === undefined) return;
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = String(value);
    form.appendChild(input);
  });
  document.body.appendChild(form);
  form.submit();
}

function PaymentFailureContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { completeLoginWithToken } = useAuth();
  const txnid = searchParams.get("txnid");
  const paymentType = searchParams.get("type");
  const initialVerificationPending =
    searchParams.get("status") === "verification_pending";

  const [verificationPending, setVerificationPending] = useState(
    initialVerificationPending
  );
  const [retrying, setRetrying] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [retryError, setRetryError] = useState("");
  const [statusNotice, setStatusNotice] = useState("");
  const [hasRegToken, setHasRegToken] = useState(false);
  const actionInFlightRef = useRef(false);

  useEffect(() => {
    setHasRegToken(Boolean(localStorage.getItem("ICH Meds_reg_token")));

    const handlePageShow = (event: PageTransitionEvent) => {
      removeStalePayUForms();
      if (event.persisted) {
        actionInFlightRef.current = false;
        setRetrying(false);
        setCheckingStatus(false);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  async function handleCheckStatus() {
    if (actionInFlightRef.current || retrying || checkingStatus) return;
    const regToken = localStorage.getItem("ICH Meds_reg_token");
    if (!regToken) return;

    actionInFlightRef.current = true;
    setCheckingStatus(true);
    setRetryError("");
    setStatusNotice("");
    let navigating = false;

    try {
      const res = await api.post(
        "/registration-payment/check-status",
        {},
        { headers: { Authorization: `Bearer ${regToken}` } }
      );
      const data = res.data;

      if (data?.status === "PAID" && isValidJwtToken(data?.token)) {
        completeLoginWithToken(data.token);
        localStorage.removeItem("ICH Meds_reg_token");
        navigating = true;
        router.push("/dashboard");
        return;
      }

      if (data?.status === "FAILED" || data?.status === "NOT_STARTED") {
        setVerificationPending(false);
        setStatusNotice(
          "PayU confirmed the earlier attempt was not captured. You can now safely retry your ₹10 payment."
        );
        return;
      }

      setVerificationPending(true);
      setStatusNotice(
        data?.message ||
          "Payment verification is still in progress with PayU. Please wait before trying again."
      );
    } catch (err: any) {
      if (err?.response?.data?.verificationPending) {
        setVerificationPending(true);
      }
      setRetryError(
        err?.response?.data?.error ||
          "Could not verify payment status right now. Please check again shortly."
      );
    } finally {
      if (!navigating) {
        actionInFlightRef.current = false;
        setCheckingStatus(false);
      }
    }
  }

  async function handleRetryRegistrationPayment() {
    if (
      actionInFlightRef.current ||
      retrying ||
      checkingStatus ||
      verificationPending
    ) {
      return;
    }
    const regToken = localStorage.getItem("ICH Meds_reg_token");
    if (!regToken) return;

    actionInFlightRef.current = true;
    setRetrying(true);
    setRetryError("");
    setStatusNotice("");
    let navigatingAway = false;

    try {
      const res = await api.post(
        "/registration-payment/create-registration-payment",
        {},
        { headers: { Authorization: `Bearer ${regToken}` } }
      );
      const data = res.data;

      if (data.alreadyPaid) {
        if (data.status === "PAID" && isValidJwtToken(data.token)) {
          completeLoginWithToken(data.token);
          localStorage.removeItem("ICH Meds_reg_token");
          navigatingAway = true;
          router.push("/dashboard");
          return;
        }
        navigatingAway = true;
        router.push("/login");
        return;
      }

      if (
        data.paymentUrl &&
        data.fields &&
        typeof data.fields === "object" &&
        (data.fields as Record<string, unknown>).txnid &&
        (data.fields as Record<string, unknown>).hash
      ) {
        navigatingAway = true;
        submitFreshPayUForm(
          data.paymentUrl,
          data.fields as Record<string, unknown>
        );
      } else {
        setRetryError("Could not initiate retry payment.");
      }
    } catch (err: any) {
      if (err?.response?.data?.verificationPending) {
        setVerificationPending(true);
      }
      setRetryError(
        err?.response?.data?.error ||
          "Could not initiate retry payment. Please try again."
      );
    } finally {
      if (!navigatingAway) {
        actionInFlightRef.current = false;
        setRetrying(false);
      }
    }
  }

  if (paymentType === "appointment") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-red-100 p-4">
        <div className="w-full max-w-md rounded-lg bg-white p-8 text-center shadow-md">
          <h1 className="mb-4 text-2xl font-bold text-red-800">
            Appointment Payment Unsuccessful
          </h1>
          {txnid && (
            <p className="mb-4 text-sm text-gray-700">
              Transaction ID: <span className="font-mono">{txnid}</span>
            </p>
          )}
          <p className="mb-6 text-gray-600">
            Your appointment payment could not be completed. You can retry payment from your appointments page.
          </p>
          <Link
            href="/dashboard/appointments"
            className="inline-block rounded-lg bg-red-700 px-6 py-3 font-semibold text-white hover:bg-red-800"
          >
            Back to Appointments
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex min-h-screen items-center justify-center p-4 ${verificationPending ? "bg-amber-100" : "bg-red-100"}`}>
      <div className="w-full max-w-md rounded-lg bg-white p-8 text-center shadow-md">
        <h1 className={`mb-4 text-2xl font-bold ${verificationPending ? "text-amber-800" : "text-red-800"}`}>
          {verificationPending ? "Payment Verification Pending" : "Registration Payment Unsuccessful"}
        </h1>

        {txnid && (
          <p className="mb-4 text-sm text-gray-700">
            Transaction ID: <span className="font-mono">{txnid}</span>
          </p>
        )}

        {verificationPending ? (
          <p className="mb-6 text-gray-600">
            PayU has not yet provided final payment verification. Please do not make another payment.
            Your payment status is being reconciled—check status below before retrying.
          </p>
        ) : (
          <p className="mb-6 text-gray-600">
            Your registration payment could not be completed. Your account remains inactive until the ₹10 registration payment is verified.
          </p>
        )}

        {statusNotice && (
          <p className="mb-4 text-sm text-emerald-700 font-medium">{statusNotice}</p>
        )}

        {retryError && (
          <p className="mb-4 text-sm text-red-600">{retryError}</p>
        )}

        <div className="flex flex-col gap-3">
          {verificationPending && hasRegToken && (
            <button
              type="button"
              onClick={handleCheckStatus}
              disabled={checkingStatus}
              className="inline-block rounded-lg bg-amber-700 px-6 py-3 font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
            >
              {checkingStatus ? "Checking with PayU..." : "Check Payment Status"}
            </button>
          )}
          {!verificationPending && hasRegToken && (
            <button
              type="button"
              onClick={handleRetryRegistrationPayment}
              disabled={retrying}
              className="inline-block rounded-lg bg-emerald-600 px-6 py-3 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {retrying ? "Redirecting to PayU..." : "Retry ₹10 Payment"}
            </button>
          )}
          <Link
            href={verificationPending ? "/login" : "/register"}
            className={`inline-block rounded-lg px-6 py-3 font-semibold text-white ${verificationPending ? "bg-slate-700 hover:bg-slate-800" : "bg-red-700 hover:bg-red-800"}`}
          >
            {verificationPending ? "Go to Login" : "Return to Registration"}
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function PaymentFailure() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center">Loading...</div>}>
      <PaymentFailureContent />
    </Suspense>
  );
}
