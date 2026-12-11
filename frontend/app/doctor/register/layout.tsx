import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'ICH Meds — Doctor Registration',
};

export default function DoctorRegisterLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
