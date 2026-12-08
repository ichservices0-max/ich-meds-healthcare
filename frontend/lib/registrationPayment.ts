import api, { authApi } from "@/lib/api";
import { getToken } from "@/lib/auth";

export const REG_TOKEN_KEY = "ICH Meds_reg_token";

export function isValidJwtToken(token: unknown): token is string {
  return (
    typeof token === "string" &&
    token.split(".").length === 3 &&
    token.length > 20
  );
}

export function isJwtExpired(token: string): boolean {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return true;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    );
    const payload = JSON.parse(json) as { exp?: number };
    if (typeof payload.exp !== "number") return false;
    return payload.exp * 1000 <= Date.now();
  } catch {
    return true;
  }
}

function isAllowedPatientOrRegToken(token: string): boolean {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    );
    const payload = JSON.parse(json) as { role?: string };
    return !payload.role || payload.role === "registration" || payload.role === "patient";
  } catch {
    return false;
  }
}

export function getActiveVerificationTokens(): string[] {
  if (typeof window === "undefined") return [];
  const candidates: string[] = [];
  const regToken = localStorage.getItem(REG_TOKEN_KEY);
  const authToken = getToken();

  if (
    regToken &&
    isValidJwtToken(regToken) &&
    !isJwtExpired(regToken) &&
    isAllowedPatientOrRegToken(regToken)
  ) {
    candidates.push(regToken);
  }
  if (
    authToken &&
    isValidJwtToken(authToken) &&
    !isJwtExpired(authToken) &&
    isAllowedPatientOrRegToken(authToken) &&
    !candidates.includes(authToken)
  ) {
    candidates.push(authToken);
  }
  return candidates;
}

export function isValidTxnIdFormat(txnid: string | null): boolean {
  if (!txnid) return true;
  return /^[a-zA-Z0-9_-]{4,100}$/.test(txnid.trim());
}

export function removeStalePayUForms(): void {
  if (typeof document === "undefined") return;
  document
    .querySelectorAll('form[data-payu-checkout="true"]')
    .forEach((el) => el.remove());
}

export function submitFreshPayUForm(
  paymentUrl: string,
  fields: Record<string, unknown>
): void {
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

export interface CheckStatusResult {
  status?: string;
  alreadyPaid?: boolean;
  token?: string;
  txnid?: string;
  amount?: string;
  message?: string;
  verificationPending?: boolean;
  canRetry?: boolean;
}

export async function checkRegistrationPaymentStatus(
  txnid: string | null,
  token: string
): Promise<CheckStatusResult> {
  const payload = txnid && txnid.trim() ? { txnid: txnid.trim() } : {};
  const res = await api.post("/registration-payment/check-status", payload, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.data as CheckStatusResult;
}

export async function recoverSessionAndCheckStatus(params: {
  email: string;
  password: string;
  txnid: string | null;
  completeLoginWithToken: (token: string) => void;
}): Promise<CheckStatusResult> {
  const { email, password, txnid, completeLoginWithToken } = params;

  try {
    const loginRes = await authApi.login(email.trim(), password);
    const loginData = loginRes.data as unknown as {
      token?: string;
    };
    const token = loginData?.token;
    if (!isValidJwtToken(token)) {
      throw new Error("Could not restore your patient session.");
    }
    completeLoginWithToken(token);
    if (typeof window !== "undefined") {
      localStorage.removeItem(REG_TOKEN_KEY);
    }
    return await checkRegistrationPaymentStatus(txnid, token);
  } catch (err: any) {
    const errData = err?.response?.data;
    if (
      err?.response?.status === 403 &&
      errData?.code === "REGISTRATION_PAYMENT_REQUIRED" &&
      isValidJwtToken(errData?.registrationToken)
    ) {
      const regToken = errData.registrationToken as string;
      if (typeof window !== "undefined") {
        localStorage.setItem(REG_TOKEN_KEY, regToken);
      }
      return await checkRegistrationPaymentStatus(txnid, regToken);
    }
    throw err;
  }
}

export function mapTransactionErrorMessage(code?: string): string | null {
  switch (code) {
    case "INVALID_TXNID":
      return "The transaction ID in this link is invalid.";
    case "TXNID_NOT_FOUND":
      return "We could not find a registration payment matching this transaction ID.";
    case "OWNERSHIP_MISMATCH":
      return "This transaction ID does not belong to your signed-in patient account.";
    case "AMOUNT_MISMATCH":
      return "This transaction amount does not match the ₹10 registration charge.";
    default:
      return null;
  }
}
