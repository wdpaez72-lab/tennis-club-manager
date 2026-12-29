'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Shows the single-use invitation URL returned by the server action with a
 * read-only input (easy to select on mobile) and a copy-to-clipboard button.
 */
export function InviteLink({ url }: { url: string }) {
  const t = useTranslations('Common');
  const inputId = useId();
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard can be blocked (HTTP or denied permission): the input stays selectable.
      setCopied(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
      <Label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">
        {t('inviteLinkLabel')}
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={inputId}
          readOnly
          value={url}
          onFocus={(event) => event.currentTarget.select()}
          className="font-mono text-xs"
          aria-label={t('inviteLinkLabel')}
        />
        <Button type="button" variant="outline" onClick={handleCopy} className="shrink-0">
          {copied ? (
            <Check className="size-4 text-success" aria-hidden="true" />
          ) : (
            <Copy className="size-4" aria-hidden="true" />
          )}
          {copied ? t('copied') : t('copyLink')}
        </Button>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{t('inviteLinkHelp')}</p>
    </div>
  );
}
