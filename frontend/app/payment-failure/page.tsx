"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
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
import api from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import {
  REG_TOKEN_KEY,
  checkRegistrationPaymentStatus,
  getActiveVerificationTokens,
  isValidJwtToken,
  isValidTxnIdFormat,
  mapTransactionErrorMessage,
  recoverSessionAndCheckStatus,
  removeStalePayUForms,
  submitFreshPayUForm,
  type CheckStatusResult,
} from "@/lib/registrationPayment";

type FailurePageState =
  | "verifying"
  | "verified"
  | "already_active"
  | "pending"
  | "failed"
  | "invalid_txnid"
  | "session_expired";

function PaymentFailureContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { completeLoginWithToken } = useAuth();
  const txnid = searchParams.get("txnid");
  const paymentType = searchParams.get("type");
  const initialVerificationPending =
    searchParams.get("status") === "verification_pending";

  const [pageState, setPageState] = useState<FailurePageState>(
    paymentType === "appointment" ? "failed" : "verifying"
  );
  const [verifiedTxnid, setVerifiedTxnid] = useState<string | null>(txnid);
  const [alreadyPaid, setAlreadyPaid] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [retryError, setRetryError] = useState("");
  const [statusNotice, setStatusNotice] = useState("");
  const [hasActiveToken, setHasActiveToken] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");
  const actionInFlightRef = useRef(false);

  useEffect(() => {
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

  const applyCheckResult = useCallback(
    (data: CheckStatusResult) => {
      if (data?.txnid) {
        setVerifiedTxnid(data.txnid);
      }

      const isAlreadyPaid = Boolean(data?.alreadyPaid || data?.status === "PAID");
      setAlreadyPaid(isAlreadyPaid);

      if (data?.status === "PAID" && isValidJwtToken(data?.token)) {
        completeLoginWithToken(data.token);
        if (typeof window !== "undefined") {
          localStorage.removeItem(REG_TOKEN_KEY);
        }
        if (!txnid || !txnid.trim()) {
          setPageState("already_active");
          setStatusNotice(
            "No failed transaction was found for this link. Your ICH Meds patient account is already active."
          );
          return;
        }
        setPageState("verified");
        setStatusNotice(
          "PayU confirmed your ₹10 profile-making payment succeeded. Your ICH Meds patient account is active."
        );
        return;
      }

      if (data?.status === "FAILED" || data?.status === "NOT_STARTED") {
        setPageState("failed");
        if (isAlreadyPaid) {
          setStatusNotice(
            data?.message ||
              "PayU confirmed this transaction failed, but your ICH Meds registration is already active from another verified ₹10 payment."
          );
          return;
        }
        setStatusNotice(
          data?.status === "FAILED"
            ? "PayU confirmed the earlier attempt was not completed. You can safely retry your ₹10 registration payment."
            : "Your ₹10 registration payment is not completed yet. You can safely try the payment below."
        );
        return;
      }

      setPageState("pending");
      setStatusNotice(
        data?.message ||
          "Payment verification is still in progress with PayU. Please do not make another payment yet."
      );
    },
    [completeLoginWithToken, txnid]
  );

  const verifyCurrentStatus = useCallback(async () => {
    if (paymentType === "appointment") return;
    if (actionInFlightRef.current || retrying) return;

    if (!isValidTxnIdFormat(txnid)) {
      setPageState("invalid_txnid");
      setStatusNotice("The transaction ID in this link is invalid.");
      return;
    }

    const tokens = getActiveVerificationTokens();
    setHasActiveToken(tokens.length > 0);

    if (tokens.length === 0) {
      setPageState("session_expired");
      setStatusNotice(
        initialVerificationPending
          ? "Your registration session has expired while PayU verification is pending. Sign in below to check your payment status safely."
          : "Your registration session has expired or is missing. Sign in below to verify your payment status before retrying."
      );
      return;
    }

    actionInFlightRef.current = true;
    setCheckingStatus(true);
    setRetryError("");
    setStatusNotice("");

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
        setHasActiveToken(false);
        setPageState("session_expired");
        setStatusNotice(
          "Your registration session has expired. Sign in below to verify your payment status."
        );
      }
    } catch (err: any) {
      const errStatus = err?.response?.status;
      const errCode = err?.response?.data?.code as string | undefined;

      if (errStatus === 401) {
        setHasActiveToken(false);
        setPageState("session_expired");
        setStatusNotice(
          "Your registration session has expired. Sign in below to verify your payment status."
        );
        return;
      }

      const txError = mapTransactionErrorMessage(errCode);
      if (txError) {
        setPageState("invalid_txnid");
        setStatusNotice(txError);
        return;
      }

      setPageState("pending");
      setStatusNotice(
        "PayU has not yet provided final payment verification. Please do not make another payment—re-check your status shortly."
      );
    } finally {
      actionInFlightRef.current = false;
      setCheckingStatus(false);
    }
  }, [paymentType, retrying, txnid, initialVerificationPending, applyCheckResult]);

  useEffect(() => {
    if (paymentType === "appointment") return;
    verifyCurrentStatus();
  }, [paymentType, verifyCurrentStatus]);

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
      setHasActiveToken(getActiveVerificationTokens().length > 0);
      applyCheckResult(data);
    } catch (err: any) {
      const errCode = err?.response?.data?.code as string | undefined;
      const txError = mapTransactionErrorMessage(errCode);
      if (txError) {
        setPageState("invalid_txnid");
        setStatusNotice(txError);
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

  async function handleRetryRegistrationPayment() {
    if (
      actionInFlightRef.current ||
      retrying ||
      checkingStatus ||
      pageState !== "failed" ||
      alreadyPaid
    ) {
      return;
    }
    const tokens = getActiveVerificationTokens();
    if (tokens.length === 0) {
      setPageState("session_expired");
      setStatusNotice(
        "Your registration session has expired. Sign in below to continue."
      );
      return;
    }

    actionInFlightRef.current = true;
    setRetrying(true);
    setRetryError("");
    let navigatingAway = false;

    try {
      const res = await api.post(
        "/registration-payment/create-registration-payment",
        {},
        { headers: { Authorization: `Bearer ${tokens[0]}` } }
      );
      const data = res.data;

      if (data.alreadyPaid) {
        if (data.status === "PAID" && isValidJwtToken(data.token)) {
          completeLoginWithToken(data.token);
          if (typeof window !== "undefined") {
            localStorage.removeItem(REG_TOKEN_KEY);
          }
          setPageState("verified");
          setStatusNotice(
            "Your ₹10 profile-making charge has already been verified. Your account is active."
          );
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
        setRetryError("Could not initiate retry payment. Please try again.");
      }
    } catch (err: any) {
      if (err?.response?.status === 401) {
        setPageState("session_expired");
        setStatusNotice(
          "Your registration session has expired. Sign in below to verify your status."
        );
        return;
      }
      if (err?.response?.data?.verificationPending) {
        setPageState("pending");
        setStatusNotice(
          "Your previous payment is still being verified with PayU. Please do not make another payment yet."
        );
        return;
      }
      setRetryError(
        "Could not initiate retry payment right now. Please re-check your payment status first."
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
      <div className="flex min-h-screen items-center justify-center bg-red-50 p-4">
        <div className="w-full max-w-md rounded-2xl border border-red-100 bg-white p-8 text-center shadow-lg">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-700">
            <XCircle className="h-7 w-7" />
          </div>
          <p className="mb-1 text-xs font-bold uppercase tracking-wider text-red-700">
            ICH Meds
          </p>
          <h1 className="mb-3 text-2xl font-bold text-slate-900">
            Appointment Payment Unsuccessful
          </h1>
          {txnid && (
            <p className="mb-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Transaction ID: <span className="font-mono font-medium">{txnid}</span>
            </p>
          )}
          <p className="mb-6 text-sm text-slate-600">
            Your appointment payment could not be completed. You can retry payment from your appointments page.
          </p>
          <Link
            href="/dashboard/appointments"
            className="inline-flex w-full items-center justify-center rounded-xl bg-red-700 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-800"
          >
            Back to Appointments
          </Link>
        </div>
      </div>
    );
  }

  const bgClass =
    pageState === "verified" || pageState === "already_active"
      ? "bg-emerald-50"
      : pageState === "failed" || pageState === "invalid_txnid"
        ? "bg-red-50"
        : pageState === "verifying"
          ? "bg-slate-50"
          : "bg-amber-50";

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
          {pageState === "verifying" && (
            <>
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-700">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
              <h1 className="mb-2 text-2xl font-bold text-slate-900">
                Checking Payment Status...
              </h1>
              <p className="mb-4 text-sm text-slate-600">
                Reconciling your ₹10 registration payment directly with PayU before taking any action.
              </p>
            </>
          )}

          {pageState === "verified" && (
            <>
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <h1 className="mb-2 text-2xl font-bold text-emerald-800">
                Payment Successful
              </h1>
              {verifiedTxnid && (
                <p className="mb-3 rounded-lg bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
                  Transaction ID:{" "}
                  <span className="font-mono font-medium">{verifiedTxnid}</span>
                </p>
              )}
              <p className="mb-6 text-sm text-slate-600">{statusNotice}</p>
              <Link
                href="/dashboard"
                className="inline-flex w-full items-center justify-center rounded-xl bg-emerald-700 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-800"
              >
                Continue to Patient Dashboard
              </Link>
            </>
          )}

          {pageState === "already_active" && (
            <>
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <ShieldCheck className="h-7 w-7" />
              </div>
              <h1 className="mb-2 text-2xl font-bold text-slate-900">
                Account Already Active
              </h1>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-emerald-700">
                No Failed Transaction Found
              </p>
              <p className="mb-6 text-sm text-slate-600">{statusNotice}</p>
              <Link
                href="/dashboard"
                className="inline-flex w-full items-center justify-center rounded-xl bg-emerald-700 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-800"
              >
                Continue to Patient Dashboard
              </Link>
            </>
          )}

          {pageState === "pending" && (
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
              <p className="mb-6 text-sm text-amber-800">{statusNotice}</p>
              <div className="flex flex-col gap-3">
                <button
                  type="button"
                  onClick={verifyCurrentStatus}
                  disabled={checkingStatus}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-700 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-amber-800 disabled:opacity-50"
                >
                  {checkingStatus ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  {checkingStatus ? "Checking with PayU..." : "Re-check Payment Status"}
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

          {pageState === "failed" && (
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
              <p className="mb-5 text-sm text-slate-600">
                {statusNotice ||
                  "Your ₹10 registration payment could not be completed. Your account remains inactive until the registration payment is verified."}
              </p>

              {retryError && (
                <p className="mb-4 text-xs font-medium text-red-600">{retryError}</p>
              )}

              <div className="flex flex-col gap-3">
                {alreadyPaid ? (
                  <Link
                    href="/dashboard"
                    className="inline-flex w-full items-center justify-center rounded-xl bg-emerald-700 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-800"
                  >
                    Continue to Patient Dashboard
                  </Link>
                ) : (
                  hasActiveToken && (
                    <button
                      type="button"
                      onClick={handleRetryRegistrationPayment}
                      disabled={retrying}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {retrying ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Redirecting to PayU...
                        </>
                      ) : (
                        "Retry ₹10 Payment"
                      )}
                    </button>
                  )
                )}
                <button
                  type="button"
                  onClick={verifyCurrentStatus}
                  disabled={checkingStatus}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 px-6 py-3 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className="h-4 w-4" />
                  Re-check Payment Status
                </button>
                <div className="flex gap-3">
                  <Link
                    href="/register"
                    className="inline-flex flex-1 items-center justify-center rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    Return to Registration
                  </Link>
                  <Link
                    href="/login"
                    className="inline-flex flex-1 items-center justify-center rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    Go to Login
                  </Link>
                </div>
              </div>
            </>
          )}

          {pageState === "invalid_txnid" && (
            <>
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-700">
                <AlertCircle className="h-7 w-7" />
              </div>
              <h1 className="mb-2 text-2xl font-bold text-red-800">
                Unable to Verify Transaction
              </h1>
              <p className="mb-6 text-sm text-slate-600">{statusNotice}</p>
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

          {pageState === "session_expired" && (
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
              <p className="mb-5 text-sm text-slate-600">{statusNotice}</p>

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
                <Link href="/register" className="hover:text-slate-700">
                  Return to Registration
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

export default function PaymentFailure() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 text-sm text-slate-600">
          Loading payment status...
        </div>
      }
    >
      <PaymentFailureContent />
    </Suspense>
  );
}
