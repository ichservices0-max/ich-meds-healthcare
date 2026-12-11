export const LEGAL_CONFIG = {
  appName: 'ICH Meds',
  websiteUrl: 'https://www.ichmeds.in',
  legalEntityName: process.env.NEXT_PUBLIC_LEGAL_ENTITY_NAME?.trim() || '',
  supportEmail: process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() || 'ichserivces0@gmail.com',
  supportPhone: process.env.NEXT_PUBLIC_SUPPORT_PHONE?.trim() || '',
  businessAddress: process.env.NEXT_PUBLIC_BUSINESS_ADDRESS?.trim() || '',
  grievanceOfficerName: process.env.NEXT_PUBLIC_GRIEVANCE_OFFICER_NAME?.trim() || '',
  grievanceOfficerEmail: process.env.NEXT_PUBLIC_GRIEVANCE_OFFICER_EMAIL?.trim() || '',
  grievanceOfficerPhone: process.env.NEXT_PUBLIC_GRIEVANCE_OFFICER_PHONE?.trim() || '',
  lastUpdated: 'December 11, 2026',
} as const;

export const UNCONFIGURED_LABEL = 'Not yet configured — must be set before public launch';
