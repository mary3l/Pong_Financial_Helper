/** A question to tap instead of a paragraph to read every time: closed until it's asked. */
export function Why({ question, children }: { question: string; children: React.ReactNode }) {
  return (
    <details>
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 text-footnote font-extrabold text-sea-dark [&::-webkit-details-marker]:hidden">
        {question}
        <span aria-hidden="true">›</span>
      </summary>
      <p className="pb-2 text-footnote leading-relaxed text-muted">{children}</p>
    </details>
  );
}
