'use client';

import { useTranslations } from 'next-intl';
import { ArrowLeft, FileDown, Printer } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';

/** Print toolbar shown above printable documents; hidden when printing. */
export function PrintToolbar({
  backHref,
  backLabel,
  pdfHref,
  pdfLabel,
}: {
  backHref: string;
  backLabel: string;
  pdfHref: string;
  pdfLabel?: string;
}) {
  const t = useTranslations('Documents');
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden">
      <Link href={backHref} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
        <ArrowLeft className="size-4" aria-hidden="true" />
        {backLabel}
      </Link>
      <div className="flex flex-1 flex-wrap justify-end gap-2">
        <a
          href={pdfHref}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          <FileDown className="size-4" aria-hidden="true" />
          {pdfLabel ?? t('pdfButton')}
        </a>
        <button
          type="button"
          onClick={() => window.print()}
          className={buttonVariants({ size: 'sm' })}
        >
          <Printer className="size-4" aria-hidden="true" />
          {t('printButton')}
        </button>
      </div>
    </div>
  );
}
