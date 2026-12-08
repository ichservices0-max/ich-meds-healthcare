"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import {
  REG_TOKEN_KEY,
  checkRegistrationPaymentStatus,
  getActiveVerificationTokens,
  isValidJwtToken,
  isValidTxnIdFormat,
  mapTransactionErrorMessage,
  recoverSessionAndCheckStatus,
  type CheckStatusResult,
} from "@/lib/registrationPayment";

type VerificationState =
  | "verifying"
  | "verified"
  | "pending"
  | "failed"
  | "invalid_txnid"
  | "session_expired";

function PaymentSuccessContent() {
  const searchParams = useSearchParams();
  const txnid = searchParams.get("txnid");
  const paymentType = searchParams.get("type");
  const { completeLoginWithToken } = useAuth();

  const [verificationState, setVerificationState] = useState<VerificationState>(
    paymentType === "appointment" ? "verified" : "verifying"
  );
  const [verifiedTxnid, setVerifiedTxnid] = useState<string | null>(txnid);
  const [statusMessage, setStatusMessage] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");
  const checkInFlightRef = useRef(false);

  const applyCheckResult = useCallback(
    (data: CheckStatusResult) => {
      if (data?.txnid) {
        setVerifiedTxnid(data.txnid);
      }

      if (data?.status === "PAID" && isValidJwtToken(data?.token)) {
        completeLoginWithToken(data.token);
        if (typeof window !== "undefined") {
          localStorage.removeItem(REG_TOKEN_KEY);
        }
        setVerificationState("verified");
        setStatusMessage("");
        return;
      }

      if (data?.status === "FAILED" || data?.status === "NOT_STARTED") {
        setVerificationState("failed");
        setStatusMessage(
          data?.message ||
            "PayU confirmed that this ₹10 registration payment was not completed. Your patient profile is not active yet."
        );
        return;
      }

      setVerificationState("pending");
      setStatusMessage(
        data?.message ||
          "PayU has not yet confirmed the final outcome of your payment. Please do not make another payment yet."
      );
    },
    [completeLoginWithToken]
  );

  const verifyRegistrationStatus = useCallback(async () => {
    if (paymentType === "appointment") return;
    if (checkInFlightRef.current) return;

    if (!isValidTxnIdFormat(txnid)) {
      setVerificationState("invalid_txnid");
      setStatusMessage("The transaction ID in this link is invalid.");
      return;
    }

    const tokens = getActiveVerificationTokens();
    if (tokens.length === 0) {
      setVerificationState("session_expired");
      setStatusMessage(
        "Your registration session has expired or is missing. Sign in below to securely verify your ₹10 registration payment."
      );
      return;
    }

    checkInFlightRef.current = true;
    setVerificationState("verifying");
    setStatusMessage("");

    try {
      let lastError: any = null;
      for (const token of tokens) {
        try {
          const data = await checkRegistrationPaymentStatus(txnid, token);
          applyCheckResult(data);
          return;
        } catch (err: any) {
          lastError = err;
          if (err?.response?.status === 401) {
            continue;
          }
          throw err;
        }
      }

      if (lastError?.response?.status === 401) {
        setVerificationState("session_expired");
        setStatusMessage(
          "Your registration session has expired. Sign in below to securely verify your ₹10 registration payment."
        );
      }
    } catch (err: any) {
      const errStatus = err?.response?.status;
      const errCode = err?.response?.data?.code as string | undefined;

      if (errStatus === 401) {
        setVerificationState("session_expired");
        setStatusMessage(
          "Your registration session has expired. Sign in below to securely verify your ₹10 registration payment."
        );
        return;
      }

      const txError = mapTransactionErrorMessage(errCode);
      if (txError) {
        setVerificationState("invalid_txnid");
        setStatusMessage(txError);
        return;
      }

      setVerificationState("pending");
      setStatusMessage(
        "Payment verification is currently pending reconciliation with PayU. Please do not pay again—re-check your status shortly."
      );
    } finally {
      checkInFlightRef.current = false;
    }
  }, [paymentType, txnid, applyCheckResult]);

  useEffect(() => {
    if (paymentType === "appointment") return;
    verifyRegistrationStatus();
  }, [paymentType, verifyRegistrationStatus]);

  async function handleSessionRecovery(e: React.FormEvent) {
    e.preventDefault();
    if (recovering) return;
    setRecovering(true);
    setRecoveryError("");

    try {
      const data = await recoverSessionAndCheckStatus({
        email,
        password,
        txnid,
        completeLoginWithToken,
      });
      applyCheckResult(data);
    } catch (err: any) {
      const errCode = err?.response?.data?.code as string | undefined;
      const txError = mapTransactionErrorMessage(errCode);
      if (txError) {
        setVerificationState("invalid_txnid");
        setStatusMessage(txError);
        return;
      }
      if (err?.response?.status === 401) {
        setRecoveryError("Invalid email or password. Please try again.");
      } else {
        setRecoveryError(
          "Could not verify your payment right now. Please try again or use the login page."
        );
      }
    } finally {
      setRecovering(false);
    }
  }

  if (paymentType === "appointment") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-emerald-50 p-4">
        <div className="w-full max-w-md rounded-2xl border border-emerald-100 bg-white p-8 text-center shadow-lg">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <p className="mb-1 text-xs font-bold uppercase tracking-wider text-emerald-700">
            ICH Meds
          </p>
          <h1 className="mb-3 text-2xl font-bold text-slate-900">
            Appointment Payment Successful
          </h1>
          {txnid && (
            <p className="mb-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Transaction ID: <span className="font-mono font-medium">{txnid}</span>
            </p>
          )}
          <p className="mb-6 text-sm text-slate-600">
            Your appointment payment has been verified and your booking is confirmed.
          </p>
          <Link
            href="/dashboard/appointments"
            className="inline-flex w-full items-center justify-center rounded-xl bg-emerald-700 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-800"
          >
            View Appointments
          </Link>
        </div>
      </div>
    );
  }

  const bgClass =
    verificationState === "verified"
      ? "bg-emerald-50"
      : verificationState === "failed" || verificationState === "invalid_txnid"
        ? "bg-red-50"
        : verificationState === "verifying"
          ? "bg-slate-50"
          : "bg-amber-50";

  const failureHref = txnid
    ? `/payment-failure?txnid=${encodeURIComponent(txnid)}`
    : "/payment-failure";

  return (
    <div className={`flex min-h-screen items-center justify-center p-4 ${bgClass}`}>
      <div className="w-full max-w-md rounded-2xl border border-slate-200/80 bg-white p-6 shadow-lg sm:p-8">
        <div className="mb-5 flex items-center justify-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 text-xs font-black text-white shadow-sm">
            ICH
          </div>
          <span className="text-lg font-bold tracking-tight text-slate-900">
            ICH Meds
          </span>
        </div>

        <div className="text-center">
          {verificationState === "verifying" && (
            <>
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-700">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
              <h1 className="mb-2 text-2xl font-bold text-slate-900">
                Verifying Payment...
              </h1>
              <p className="mb-4 text-sm text-slate-600">
                Confirming your ₹10 profile-making charge directly with PayU. Please wait...
              </p>
            </>
          )}

          {verificationState === "verified" && (
            <>
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <h1 className="mb-2 text-2xl font-bold text-emerald-800">
                Payment Successful
              </h1>
              <p className="mb-5 text-sm text-slate-600">
                Your ₹10 profile-making charge has been received and verified. Your ICH Meds patient account is now active.
              </p>
              {verifiedTxnid && (
                <p className="mb-6 rounded-lg bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
                  Transaction ID:{" "}
                  <span className="font-mono font-medium">{verifiedTxnid}</span>
                </p>
              )}
              <Link
                href="/dashboard"
                className="inline-flex w-full items-center justify-center rounded-xl bg-emerald-700 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-800"
              >
                Continue to Patient Dashboard
              </Link>
            </>
          )}

          {verificationState === "pending" && (
            <>
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                <Clock className="h-6 w-6" />
              </div>
              <h1 className="mb-2 text-2xl font-bold text-amber-900">
                Payment Verification Pending
              </h1>
              {verifiedTxnid && (
                <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Transaction ID:{" "}
                  <span className="font-mono font-medium">{verifiedTxnid}</span>
                </p>
              )}
              <p className="mb-6 text-sm text-amber-800">{statusMessage}</p>
              <div className="flex flex-col gap-3">
                <button
                  type="button"
                  onClick={verifyRegistrationStatus}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-700 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-amber-800"
                >
                  <RefreshCw className="h-4 w-4" />
                  Re-check Payment Status
                </button>
                <Link
                  href="/login"
                  className="inline-flex w-full items-center justify-center rounded-xl border border-amber-300 px-6 py-3 text-sm font-semibold text-amber-900 transition-colors hover:bg-amber-50"
                >
                  Go to Login
                </Link>
              </div>
            </>
          )}

          {verificationState === "failed" && (
            <>
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-700">
                <XCircle className="h-7 w-7" />
              </div>
              <h1 className="mb-2 text-2xl font-bold text-red-800">
                Payment Failed
              </h1>
              {verifiedTxnid && (
                <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-900">
                  Transaction ID:{" "}
                  <span className="font-mono font-medium">{verifiedTxnid}</span>
                </p>
              )}
              <p className="mb-6 text-sm text-red-700">{statusMessage}</p>
              <div className="flex flex-col gap-3">
                <Link
                  href={failureHref}
                  className="inline-flex w-full items-center justify-center rounded-xl bg-red-700 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-800"
                >
                  Retry ₹10 Registration Payment
                </Link>
                <Link
                  href="/login"
                  className="inline-flex w-full items-center justify-center rounded-xl border border-slate-300 px-6 py-3 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                >
                  Go to Login
                </Link>
              </div>
            </>
          )}

          {verificationState === "invalid_txnid" && (
            <>
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-700">
                <AlertCircle className="h-7 w-7" />
              </div>
              <h1 className="mb-2 text-2xl font-bold text-red-800">
                Unable to Verify Transaction
              </h1>
              <p className="mb-6 text-sm text-slate-600">{statusMessage}</p>
              <div className="flex flex-col gap-3">
                <Link
                  href="/login"
                  className="inline-flex w-full items-center justify-center rounded-xl bg-slate-800 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-slate-900"
                >
                  Go to Login
                </Link>
                <Link
                  href="/register"
                  className="inline-flex w-full items-center justify-center rounded-xl border border-slate-300 px-6 py-3 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                >
                  Return to Registration
                </Link>
              </div>
            </>
          )}

          {verificationState === "session_expired" && (
            <>
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <h1 className="mb-2 text-2xl font-bold text-slate-900">
                Sign In to Verify Payment
              </h1>
              {verifiedTxnid && (
                <p className="mb-3 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-700">
                  Transaction ID:{" "}
                  <span className="font-mono font-medium">{verifiedTxnid}</span>
                </p>
              )}
              <p className="mb-5 text-sm text-slate-600">{statusMessage}</p>

              <form onSubmit={handleSessionRecovery} className="space-y-3 text-left">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Email address
                  </label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete="current-password"
                      className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-10 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                {recoveryError && (
                  <p className="text-xs font-medium text-red-600">{recoveryError}</p>
                )}

                <button
                  type="submit"
                  disabled={recovering}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
                >
                  {recovering ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Verifying Payment...
                    </>
                  ) : (
                    "Sign In & Verify Payment"
                  )}
                </button>
              </form>

              <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
                <Link href="/forgot-password" className="hover:text-slate-700">
                  Forgot password?
                </Link>
                <Link href="/login" className="font-medium text-emerald-700 hover:text-emerald-800">
                  Go to Login Page
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function PaymentSuccess() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 text-sm text-slate-600">
          Loading payment verification...
        </div>
      }
    >
      <PaymentSuccessContent />
    </Suspense>
  );
}
