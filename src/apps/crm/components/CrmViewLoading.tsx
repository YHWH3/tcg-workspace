/** Shape-matched placeholder for a CRM view whose local data has not settled.
 *  Views show this instead of an empty or "not installed" state until they know
 *  the answer, so a first paint never claims something that is not true. */
export function CrmViewLoading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div aria-busy="true" className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
      <p role="status" className="sr-only">
        {label}
      </p>
      <div className="crm-skeleton h-8 w-52" />
      <div className="crm-skeleton mt-3 h-4 w-72" />
      <div className="crm-skeleton mt-6 h-40 w-full rounded-xl" />
    </div>
  );
}
