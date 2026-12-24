"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AddPaySheet } from "@/components/pay-sheet";
import type { Account, PayPrompt } from "@/lib/data";
import { paysInPesos } from "@/lib/money";
import { rememberNotYet } from "@/lib/pay-prompt";

/**
 * "Did your pay come in?", over Home on a payday. It takes no room on the
 * page: "Not yet" and closing it leave the payday in Coming up, and it asks
 * again tomorrow.
 */
export function DidPayComeIn({
  item,
  label,
  accounts,
  today,
}: PayPrompt & { accounts: Account[]; today: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);

  // Nowhere to put it yet: Coming up's "Add pay" says to add an account.
  if (!open || !accounts.some((a) => paysInPesos(a) && !a.archived)) return null;
  return (
    <AddPaySheet
      item={item}
      accounts={accounts}
      title="Did your pay come in?"
      label={label}
      onClose={() => setOpen(false)}
      onNotYet={() => {
        rememberNotYet(item.key, today);
        setOpen(false);
        router.refresh();
      }}
    />
  );
}
