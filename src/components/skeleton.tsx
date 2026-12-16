import type { ReactNode } from "react";

// Loading skeletons: shapes that stand in for a screen while its data loads,
// so the page looks like itself at once and nothing jumps when it fills in.
// The shimmer is .bone in globals.css (still with reduced motion).

/** One shimmering block; className sets its size and shape. */
export function Bone({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`bone block rounded-md ${className}`} />;
}

/**
 * Says "Loading…" to screen readers once, around a screen's skeleton, so they
 * don't read every bone.
 */
export function PageLoading({
  children,
  className = "flex flex-col gap-4",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">Loading…</span>
      {children}
    </div>
  );
}

/** List rows (a name with a line under it, an amount on the right) in a card. */
export function RowsSkeleton({ rows = 3, className = "" }: { rows?: number; className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`flex flex-col rounded-[20px] bg-card px-4 py-1.5 ${className}`}
    >
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="flex items-center justify-between gap-3 border-b border-line-soft py-2.5 last:border-0"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Bone className={`h-4 ${i % 2 ? "w-28" : "w-40"} max-w-full`} />
            <Bone className="h-3 w-24" />
          </span>
          <Bone className="h-5 w-20" />
        </div>
      ))}
    </div>
  );
}

/** A section's real heading (and its "›" link text), with rows under it. */
export function SectionSkeleton({
  title,
  link,
  rows = 3,
}: {
  title: string;
  link?: string;
  rows?: number;
}) {
  return (
    <div className="flex flex-col gap-2.5">
      <SectionHeading title={title} link={link} />
      <RowsSkeleton rows={rows} />
    </div>
  );
}

/** The heading line on top of a section: a title, and a quiet link on the right. */
export function SectionHeading({ title, link }: { title: string; link?: string }) {
  return (
    <div aria-hidden="true" className="flex items-baseline justify-between">
      <span className="font-display text-xl font-semibold">{title}</span>
      {link && <span className="text-sm font-extrabold text-sea">{link}</span>}
    </div>
  );
}

/** A card of form fields (label over input), with a button at the bottom. */
export function FormSkeleton({
  fields = 4,
  className = "",
}: {
  fields?: number;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={`flex flex-col gap-4 rounded-[20px] bg-card p-5 ${className}`}
    >
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <Bone className={`h-3.5 ${i % 2 ? "w-20" : "w-32"}`} />
          <Bone className="h-12 w-full rounded-2xl" />
        </div>
      ))}
      <Bone className="mt-1 h-12 w-full rounded-full" />
    </div>
  );
}

/** A plain card with bones inside: a title, a big figure and a line. */
export function CardSkeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`flex flex-col gap-3 rounded-[20px] bg-card p-5 ${className}`}
    >
      <Bone className="h-4 w-32" />
      <Bone className="h-9 w-44" />
      <Bone className="h-3.5 w-56 max-w-full" />
    </div>
  );
}

/** A row of small figure tiles (label over amount), like Money's totals. */
export function TilesSkeleton({
  tiles = 3,
  className = "",
}: {
  tiles?: number;
  className?: string;
}) {
  return (
    <div aria-hidden="true" className={`grid grid-cols-2 gap-2 sm:grid-cols-3 ${className}`}>
      {Array.from({ length: tiles }, (_, i) => (
        <div key={i} className="flex flex-col gap-2 rounded-[18px] bg-card p-3.5">
          <Bone className="h-3 w-16" />
          <Bone className="h-6 w-24" />
        </div>
      ))}
    </div>
  );
}

/**
 * The two-column screens (Money, Savings): a main column of cards, and a side
 * column on wide screens.
 */
export function TwoColumnSkeleton({ main, side }: { main: ReactNode; side?: ReactNode }) {
  return (
    <PageLoading className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-start lg:gap-6">
      <div className="flex flex-col gap-4">{main}</div>
      {side && <div className="hidden flex-col gap-4 lg:flex">{side}</div>}
    </PageLoading>
  );
}

/** Grocery mode: the title, the budget card, the add bar and the list. */
export function GrocerySkeleton() {
  return (
    <PageLoading>
      <Bone className="h-9 w-48 rounded-lg" />
      <CardSkeleton />
      <Bone className="h-12 w-full rounded-2xl" />
      <RowsSkeleton rows={5} />
    </PageLoading>
  );
}
