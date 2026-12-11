/**
 * Reversible feature flags for ICH Meds frontend.
 * Default to disabled (false) unless explicitly set to 'true' in environment variables.
 */
export const VIDEO_CONSULTATION_ENABLED =
  process.env.NEXT_PUBLIC_ENABLE_VIDEO_CONSULTATION === 'true';

export const MEDICAL_REPORTS_ENABLED =
  process.env.NEXT_PUBLIC_ENABLE_MEDICAL_REPORTS === 'true';

export const CHAT_ENABLED =
  process.env.NEXT_PUBLIC_ENABLE_CHAT === 'true';
