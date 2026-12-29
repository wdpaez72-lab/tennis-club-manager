import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { ForbiddenError } from '@/lib/errors';
import { getDateKeyInTimeZone } from '@/lib/dates';
import { hasClubWideMemberScope, listMembers } from '@/modules/members/service';
import { requirePageOrgContext } from '@/modules/organizations/page-context';
import { listCharges } from '@/modules/finance/charges';
import { ForbiddenCard } from '@/components/layout/forbidden-card';
import { NewInvoiceForm } from '@/components/billing/new-invoice-form';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('NewInvoice');
  return { title: t('metaTitle') };
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function NewInvoicePage({
  searchParams,
}: {
  searchParams: Promise<{ memberId?: string | string[] }>;
}) {
  let ctx;
  try {
    ctx = await requirePageOrgContext();
  } catch (error) {
    if (error instanceof ForbiddenError) return <ForbiddenCard />;
    throw error;
  }
  if (!ctx.permissions.includes('invoices:manage') || !hasClubWideMemberScope(ctx)) {
    return <ForbiddenCard />;
  }
  const [t, tb, sp] = await Promise.all([
    getTranslations('NewInvoice'),
    getTranslations('Billing'),
    searchParams,
  ]);
  const selectedMemberId = first(sp.memberId).trim();

  const membersPage = await listMembers(ctx, { status: 'active' }, { pageSize: 100 });
  const selectedMember = membersPage.items.find((member) => member.id === selectedMemberId);
  const openCharges = selectedMember
    ? await listCharges(ctx, { memberId: selectedMember.id, status: 'open' }, { pageSize: 100 })
    : null;
  const today = getDateKeyInTimeZone(new Date(), ctx.settings.timezone);
  const { locale, currency: rawCurrency } = ctx.settings;

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-3">
        <Link
          href="/invoices"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {t('backToInvoices')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('title')}</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t('subtitle')}
        </p>
      </div>

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>{t('memberLabel')}</CardTitle>
          <CardDescription>{t('selectMemberHelp')}</CardDescription>
        </CardHeader>
        <CardContent>
          {membersPage.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noMembers')}</p>
          ) : (
            <form
              method="get"
              className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[minmax(0,1fr)_auto]"
            >
              <div className="min-w-0 space-y-2">
                <Label htmlFor="invoice-member">{t('memberLabel')}</Label>
                <Select id="invoice-member" name="memberId" defaultValue={selectedMemberId}>
                  <option value="" disabled>
                    {t('memberPlaceholder')}
                  </option>
                  {membersPage.items.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.fullName}
                      {member.documentNumber ? ` · ${member.documentNumber}` : ''}
                    </option>
                  ))}
                </Select>
              </div>
              <SubmitButton pendingChildren={t('selectMember')}>{t('selectMember')}</SubmitButton>
            </form>
          )}
        </CardContent>
      </Card>

      {selectedMember ? (
        openCharges && openCharges.items.length > 0 ? (
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>{selectedMember.fullName}</CardTitle>
              <CardDescription>{t('chargesLabel')}</CardDescription>
            </CardHeader>
            <CardContent>
              <NewInvoiceForm
                memberId={selectedMember.id}
                charges={openCharges.items.map((charge) => ({
                  id: charge.id,
                  description: charge.description,
                  type: charge.type,
                  amountCents: charge.amountCents,
                  discountCents: charge.discountCents,
                  dueDate: charge.dueDate,
                }))}
                locale={locale}
                currency={rawCurrency || 'COP'}
                defaultIssueDate={today}
              />
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="flex flex-col items-start gap-3 py-8">
              <p className="text-sm text-muted-foreground">{t('noOpenCharges')}</p>
              <Link
                href={`/members/${selectedMember.id}?tab=billing`}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                {tb('view')} {selectedMember.fullName}
              </Link>
            </CardContent>
          </Card>
        )
      ) : (
        <p className="text-sm text-muted-foreground">{t('selectMemberHelp')}</p>
      )}
    </div>
  );
}
