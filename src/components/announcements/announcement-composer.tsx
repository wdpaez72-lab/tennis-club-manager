'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleCheck, Eye, Save, Send } from 'lucide-react';
import { initialFormActionState, type FormActionState } from '@/lib/action-state';
import { announcementComposerAction } from '@/modules/notifications/actions';
import { ROLE_KEYS } from '@/modules/auth/permissions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

export interface ComposerProgramOption {
  id: string;
  name: string;
}

export interface ComposerMemberOption {
  id: string;
  name: string;
}

type AudienceType = 'all' | 'roles' | 'programs' | 'members';

/**
 * Staff announcement composer: title/body + audience selector (whole club,
 * roles, program, selected members), a preview step that resolves the exact
 * recipient count, then a confirmed send. Drafts can be saved without sending.
 *
 * Fields are controlled so React's automatic form reset after a server action
 * does not wipe the draft while previewing; any edit after a preview
 * invalidates it so sending requires a fresh preview.
 */
export function AnnouncementComposer({
  programs,
  members,
}: {
  programs: ComposerProgramOption[];
  members: ComposerMemberOption[];
}) {
  const t = useTranslations('Announcements');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audienceType, setAudienceType] = useState<AudienceType>('all');
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [pendingIntent, setPendingIntent] = useState<'preview' | 'draft' | 'send' | null>(null);
  const [dirtySincePreview, setDirtySincePreview] = useState(true);

  const touch = () => {
    if (!dirtySincePreview) setDirtySincePreview(true);
  };
  const toggle = (list: string[], value: string, setter: (next: string[]) => void) => {
    setter(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
    touch();
  };
  const resetFields = () => {
    setTitle('');
    setBody('');
    setAudienceType('all');
    setSelectedRoles([]);
    setSelectedProgramId('');
    setSelectedMemberIds([]);
    setDirtySincePreview(true);
  };

  // Client wrapper around the server action: after a successful draft/send it
  // clears the controlled fields so the composer is ready for a new message.
  const [state, formAction, isPending] = useActionState(
    async (previousState: FormActionState, formData: FormData) => {
      const result = await announcementComposerAction(previousState, formData);
      if (result.status === 'success' && (result.intent === 'draft' || result.intent === 'send')) {
        resetFields();
      }
      return result;
    },
    initialFormActionState,
  );

  const errors = state.fieldErrors ?? {};
  const error = (name: string) =>
    errors[name] ? (
      <p className="text-sm text-destructive" role="alert">
        {errors[name]}
      </p>
    ) : null;
  const previewed = state.intent === 'preview' && state.status === 'success' && !dirtySincePreview;
  const previewCount = previewed ? state.recipientCount : undefined;
  const canSend = previewed && (previewCount ?? 0) > 0 && !isPending;
  const labelFor = (intent: 'preview' | 'draft' | 'send', idle: string, busy: string) =>
    isPending && pendingIntent === intent ? busy : idle;

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="text-base">{t('composerTitle')}</CardTitle>
        <CardDescription>{t('composerDescription')}</CardDescription>
      </CardHeader>
      <form action={formAction} noValidate>
        <CardContent className="space-y-5">
          {state.status === 'error' && state.message ? (
            <Alert variant="destructive">
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          ) : null}
          {state.status === 'success' && state.message && state.intent !== 'preview' ? (
            <Alert variant="success" role="status">
              <CircleCheck className="size-4" aria-hidden="true" />
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          ) : null}
          {state.status === 'success' && state.intent === 'preview' && !dirtySincePreview ? (
            <Alert variant={previewCount ? 'success' : 'destructive'} role="status">
              <CircleCheck className="size-4" aria-hidden="true" />
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          ) : null}

          <div className="min-w-0 space-y-2">
            <Label htmlFor="announcement-title">{t('titleLabel')}</Label>
            <Input
              id="announcement-title"
              name="title"
              maxLength={120}
              required
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                touch();
              }}
              placeholder={t('titlePlaceholder')}
              aria-invalid={errors.title ? true : undefined}
            />
            {error('title')}
          </div>

          <div className="min-w-0 space-y-2">
            <Label htmlFor="announcement-body">{t('bodyLabel')}</Label>
            <Textarea
              id="announcement-body"
              name="body"
              rows={4}
              maxLength={2000}
              required
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                touch();
              }}
              placeholder={t('bodyPlaceholder')}
              aria-invalid={errors.body ? true : undefined}
            />
            {error('body')}
          </div>

          <div className="min-w-0 space-y-3">
            <Label htmlFor="announcement-audience">{t('audienceLabel')}</Label>
            <Select
              id="announcement-audience"
              name="audienceType"
              value={audienceType}
              onChange={(event) => {
                setAudienceType(event.target.value as AudienceType);
                touch();
              }}
            >
              <option value="all">{t('audienceAll')}</option>
              <option value="roles">{t('audienceRoles')}</option>
              <option value="programs">{t('audiencePrograms')}</option>
              <option value="members">{t('audienceMembers')}</option>
            </Select>
            {error('audience')}

            {audienceType === 'roles' ? (
              <div className="min-w-0 space-y-2 rounded-lg border border-border bg-muted/20 p-3.5">
                <p className="text-xs leading-relaxed text-muted-foreground">{t('rolesHelp')}</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {ROLE_KEYS.map((role) => (
                    <label key={role} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="roles"
                        value={role}
                        checked={selectedRoles.includes(role)}
                        onChange={() => toggle(selectedRoles, role, setSelectedRoles)}
                        className="size-4 shrink-0 accent-primary"
                      />
                      <span>{t(`roleLabels.${role}`)}</span>
                    </label>
                  ))}
                </div>
                {error('roles')}
              </div>
            ) : null}

            {audienceType === 'programs' ? (
              <div className="min-w-0 space-y-2 rounded-lg border border-border bg-muted/20 p-3.5">
                <p className="text-xs leading-relaxed text-muted-foreground">{t('programsHelp')}</p>
                {programs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('noPrograms')}</p>
                ) : (
                  <Select
                    id="announcement-program"
                    name="programId"
                    value={selectedProgramId}
                    onChange={(event) => {
                      setSelectedProgramId(event.target.value);
                      touch();
                    }}
                  >
                    <option value="" disabled>
                      {t('programLabel')}
                    </option>
                    {programs.map((program) => (
                      <option key={program.id} value={program.id}>
                        {program.name}
                      </option>
                    ))}
                  </Select>
                )}
                {error('programIds')}
              </div>
            ) : null}

            {audienceType === 'members' ? (
              <div className="min-w-0 space-y-2 rounded-lg border border-border bg-muted/20 p-3.5">
                <p className="text-xs leading-relaxed text-muted-foreground">{t('membersHelp')}</p>
                {members.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('noMembers')}</p>
                ) : (
                  <div className="grid max-h-56 grid-cols-1 gap-2 overflow-y-auto rounded-lg border border-border bg-card p-3 sm:grid-cols-2">
                    {members.map((member) => (
                      <label key={member.id} className="flex min-w-0 items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="memberIds"
                          value={member.id}
                          checked={selectedMemberIds.includes(member.id)}
                          onChange={() =>
                            toggle(selectedMemberIds, member.id, setSelectedMemberIds)
                          }
                          className="size-4 shrink-0 accent-primary"
                        />
                        <span className="min-w-0 break-words">{member.name}</span>
                      </label>
                    ))}
                  </div>
                )}
                {error('memberIds')}
              </div>
            ) : null}
          </div>
        </CardContent>
        <CardFooter className="flex flex-col items-stretch gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <Button
            type="submit"
            name="intent"
            value="preview"
            variant="outline"
            disabled={isPending}
            onClick={() => {
              setPendingIntent('preview');
              setDirtySincePreview(false);
            }}
          >
            <Eye className="size-4" aria-hidden="true" />
            {labelFor('preview', t('preview'), t('previewing'))}
          </Button>
          <Button
            type="submit"
            name="intent"
            value="draft"
            variant="outline"
            disabled={isPending}
            onClick={() => setPendingIntent('draft')}
          >
            <Save className="size-4" aria-hidden="true" />
            {labelFor('draft', t('saveDraft'), t('savingDraft'))}
          </Button>
          <Button
            type="submit"
            name="intent"
            value="send"
            disabled={!canSend}
            onClick={() => setPendingIntent('send')}
          >
            <Send className="size-4" aria-hidden="true" />
            {labelFor('send', t('sendNow'), t('sending'))}
          </Button>
          <p className="text-xs leading-relaxed text-muted-foreground sm:basis-full">
            {previewed ? t('previewReady', { count: previewCount ?? 0 }) : t('previewRequired')}
          </p>
        </CardFooter>
      </form>
    </Card>
  );
}
