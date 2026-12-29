import { FileQuestion } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';

/** In-page "record not found" fallback that keeps the authenticated shell. */
export function NotFoundCard({
  title,
  description,
  backHref,
  backLabel,
}: {
  title: string;
  description: string;
  backHref: string;
  backLabel: string;
}) {
  return (
    <div className="mx-auto max-w-lg space-y-4 py-10 text-center">
      <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-secondary text-primary">
        <FileQuestion className="size-6" aria-hidden="true" />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
      <div className="pt-2">
        <Link href={backHref} className={buttonVariants({ variant: 'outline' })}>
          {backLabel}
        </Link>
      </div>
    </div>
  );
}
