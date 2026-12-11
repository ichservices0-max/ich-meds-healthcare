/**
 * Reversible feature flags for ICH Meds backend.
 * Default to disabled (false) unless explicitly set to 'true' in environment variables.
 */
export const isVideoConsultationEnabled = (): boolean =>
  process.env.ENABLE_VIDEO_CONSULTATION === 'true';

export const isMedicalReportsEnabled = (): boolean =>
  process.env.ENABLE_MEDICAL_REPORTS === 'true';

export const isChatEnabled = (): boolean =>
  process.env.ENABLE_CHAT === 'true';
