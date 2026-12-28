import Link from "next/link";
import { Suspense } from "react";
import { ChevronIcon } from "@/components/icons";
import { Shortfall, ShortfallSkeleton } from "./shortfall";

export const metadata = { title: "Fix it · Pong Money" };

// Opening /shortfall directly (or reloading it) shows it as a page. Fix it on
// Home and Plan › Bills opens the same thing as a dialog: see @modal/(.)shortfall.
export default function ShortfallPage() {
  return (
    <div className="flex flex-col gap-4 lg:max-w-xl">
      <Link href="/" className="flex h-11 items-center gap-1 self-start font-bold text-sea-dark">
        <ChevronIcon direction="left" size={20} />
        Home
      </Link>
      <Suspense fallback={<ShortfallSkeleton mode="page" />}>
        <Shortfall mode="page" />
      </Suspense>
    </div>
  );
}
