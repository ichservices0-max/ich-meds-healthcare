import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'ICH Meds — Doctor Login',
};

export default function DoctorLoginLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
