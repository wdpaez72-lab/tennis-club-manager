import { redirect } from '@/i18n/navigation';

/** Root page: send users to the dashboard (the app layout redirects to login if needed). */
export default async function IndexPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect({ href: '/dashboard', locale });
}
