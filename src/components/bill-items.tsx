"use client";

import Link from "next/link";
import { useEffect } from "react";
import type { ForecastItem } from "@/lib/forecast";
import { billHref } from "@/lib/line-bills";

/** Under a credit line's bill: opens what's on it, in Money. Nothing for any other item. */
export function SeeBillItems({ item }: { item: ForecastItem }) {
  if (!item.billIds || !item.lenderId) return null;
  const n = item.billIds.length;
  return (
    <Link
      href={billHref(item.lenderId)}
      aria-label={`See ${n} ${n === 1 ? "item" : "items"} on the ${item.name} bill`}
      className="tap w-fit text-footnote font-extrabold text-sea-dark"
    >
      See {n} {n === 1 ? "item" : "items"} ›
    </Link>
  );
}

/** Goes to `id` when the link that opened the page asked for it: the section streams in after the page. */
export function ScrollHere({ id }: { id: string }) {
  useEffect(() => {
    if (window.location.hash === `#${id}`) document.getElementById(id)?.scrollIntoView();
  }, [id]);
  return null;
}
