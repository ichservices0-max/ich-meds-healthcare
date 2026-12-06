"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import api from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";

type VerificationState =
  | "verifying"
  | "verified"
  | "pending"
  | "failed"
  | "unverified_session";

function isValidJwtToken(token: unknown): token is string {
  return (
    typeof token === "string" &&
    token.split(".").length === 3 &&
    token.length > 20
  );
}

function PaymentSuccessContent() {
  const searchParams = useSearchParams();
  const txnid = searchParams.get("txnid");
  const paymentType = searchParams.get("type");
  const { completeLoginWithToken } = useAuth();

  const [verificationState, setVerificationState] = useState<VerificationState>(
    paymentType === "appointment" ? "verified" : "verifying"
  );
  const [statusMessage, setStatusMessage] = useState("");
  const checkInFlightRef = useRef(false);

  const verifyRegistrationStatus = useCallback(async () => {
    if (paymentType === "appointment") return;
    if (checkInFlightRef.current) return;

    const regToken =
      typeof window !== "undefined"
        ? localStorage.getItem("ICH Meds_reg_token")
        : null;

    if (!regToken) {
      setVerificationState("unverified_session");
      setStatusMessage(
        "Please sign in so ICH Meds can verify your registration payment status before activating dashboard access."
      );
      return;
    }

    checkInFlightRef.current = true;
    setVerificationState("verifying");
    setStatusMessage("");

    try {
      const res = await api.post(
        "/registration-payment/check-status",
        {},
        { headers: { Authorization: `Bearer ${regToken}` } }
      );

      if (res.data?.status === "PAID" && isValidJwtToken(res.data?.token)) {
        completeLoginWithToken(res.data.token);
        localStorage.removeItem("ICH Meds_reg_token");
        setVerificationState("verified");
        return;
      }

      if (
        res.data?.status === "FAILED" ||
        res.data?.status === "NOT_STARTED"
      ) {
        setVerificationState("failed");
        setStatusMessage(
          res.data?.message ||
            "PayU reported that this registration payment was not completed. Your patient profile is not active yet."
        );
        return;
      }

      setVerificationState("pending");
      setStatusMessage(
        res.data?.message ||
          "PayU has not yet confirmed the final outcome of your payment. Please do not make another payment yet."
      );
    } catch (err: any) {
      const errData = err?.response?.data;
      setVerificationState("pending");
      setStatusMessage(
        errData?.error ||
          errData?.message ||
          "Payment verification is currently pending reconciliation with PayU. Please do not pay again—check status again shortly."
      );
    } finally {
      checkInFlightRef.current = false;
    }
  }, [paymentType, completeLoginWithToken]);

  useEffect(() => {
    if (paymentType === "appointment") return;
    verifyRegistrationStatus();
  }, [paymentType, verifyRegistrationStatus]);

  if (paymentType === "appointment") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-green-100 p-4">
        <div className="w-full max-w-md rounded-lg bg-white p-8 text-center shadow-md">
          <h1 className="mb-4 text-2xl font-bold text-green-800">
            Appointment Payment Successful!
          </h1>
          {txnid && (
            <p className="mb-4 text-sm text-gray-700">
              Transaction ID: <span className="font-mono">{txnid}</span>
            </p>
          )}
          <p className="mb-6 text-gray-600">
            Your appointment payment has been verified and your booking is confirmed.
          </p>
          <Link
            href="/dashboard/appointments"
            className="inline-block rounded-lg bg-green-700 px-6 py-3 font-semibold text-white hover:bg-green-800"
          >
            View Appointments
          </Link>
        </div>
      </div>
    );
  }

  const bgClass =
    verificationState === "verified"
      ? "bg-green-100"
      : verificationState === "failed"
        ? "bg-red-100"
        : verificationState === "verifying"
          ? "bg-slate-100"
          : "bg-amber-100";

  const headingClass =
    verificationState === "verified"
      ? "text-green-800"
      : verificationState === "failed"
        ? "text-red-800"
        : verificationState === "verifying"
          ? "text-slate-800"
          : "text-amber-800";

  const headingText =
    verificationState === "verifying"
      ? "Verifying Registration Payment..."
      : verificationState === "verified"
        ? "Registration Payment Successful!"
        : verificationState === "failed"
          ? "Registration Payment Not Completed"
          : verificationState === "unverified_session"
            ? "Sign In Required to Verify Payment"
            : "Payment Verification Pending";

  return (
    <div className={`flex min-h-screen items-center justify-center p-4 ${bgClass}`}>
      <div className="w-full max-w-md rounded-lg bg-white p-8 text-center shadow-md">
        <h1 className={`mb-4 text-2xl font-bold ${headingClass}`}>
          {headingText}
        </h1>
        {txnid && (
          <p className="mb-4 text-sm text-gray-700">
            Transaction ID: <span className="font-mono">{txnid}</span>
          </p>
        )}

        {verificationState === "verifying" && (
          <p className="mb-6 text-gray-600 text-sm">
            Confirming your ₹10 registration payment directly with PayU. Please wait...
          </p>
        )}

        {verificationState === "verified" && (
          <>
            <p className="mb-6 text-gray-600">
              Your ₹10 registration payment has been verified. Your ICH Meds patient account is activated.
            </p>
            <Link
              href="/dashboard"
              className="inline-block rounded-lg bg-green-700 px-6 py-3 font-semibold text-white hover:bg-green-800"
            >
              Continue to Dashboard
            </Link>
          </>
        )}

        {verificationState === "pending" && (
          <>
            <p className="mb-6 text-amber-800 text-sm">{statusMessage}</p>
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={verifyRegistrationStatus}
                className="inline-block rounded-lg bg-amber-700 px-6 py-3 font-semibold text-white hover:bg-amber-800"
              >
                Re-check Payment Status
              </button>
              <Link
                href="/login"
                className="inline-block rounded-lg border border-amber-700 px-6 py-3 font-semibold text-amber-800 hover:bg-amber-50"
              >
                Go to Login
              </Link>
            </div>
          </>
        )}

        {verificationState === "failed" && (
          <>
            <p className="mb-6 text-red-700 text-sm">{statusMessage}</p>
            <div className="flex flex-col gap-3">
              <Link
                href="/payment-failure"
                className="inline-block rounded-lg bg-red-700 px-6 py-3 font-semibold text-white hover:bg-red-800"
              >
                Retry ₹10 Registration Payment
              </Link>
              <Link
                href="/login"
                className="inline-block rounded-lg border border-gray-300 px-6 py-3 font-semibold text-gray-700 hover:bg-gray-50"
              >
                Go to Login
              </Link>
            </div>
          </>
        )}

        {verificationState === "unverified_session" && (
          <>
            <p className="mb-6 text-amber-800 text-sm">{statusMessage}</p>
            <Link
              href="/login"
              className="inline-block rounded-lg bg-amber-700 px-6 py-3 font-semibold text-white hover:bg-amber-800"
            >
              Sign In to Verify Status
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

export default function PaymentSuccess() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center">Loading...</div>}>
      <PaymentSuccessContent />
    </Suspense>
  );
}
