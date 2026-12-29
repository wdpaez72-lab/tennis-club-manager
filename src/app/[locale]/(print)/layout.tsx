/** Minimal layout for printable documents (invoices, receipts, statements): no app shell/navigation. */
export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-muted/40 py-4 print:bg-white print:py-0">
      <div className="mx-auto w-full max-w-3xl px-3 sm:px-4 print:max-w-none print:px-0">
        {children}
      </div>
    </div>
  );
}
