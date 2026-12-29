'use client';

import { useFormStatus } from 'react-dom';
import { LoaderCircle } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';

/**
 * Submit button for plain server-action `<form action={...}>` forms: disables
 * itself and shows a spinner + pending label while the action is in flight.
 */
export function SubmitButton({
  children,
  pendingChildren,
  disabled,
  ...props
}: ButtonProps & { pendingChildren?: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending || disabled} {...props}>
      {pending ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}
      {pending && pendingChildren ? pendingChildren : children}
    </Button>
  );
}
