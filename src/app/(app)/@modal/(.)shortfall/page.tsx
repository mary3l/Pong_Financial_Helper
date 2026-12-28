import { Suspense } from "react";
import { Modal } from "@/components/modal";
import { Shortfall, ShortfallSkeleton } from "../../shortfall/shortfall";

// Fix it opened from inside the app (Home, Plan › Bills): shown over the current page.
export default function ShortfallModal() {
  return (
    <Modal path="/shortfall" label="Fix it">
      <Suspense fallback={<ShortfallSkeleton mode="modal" />}>
        <Shortfall mode="modal" />
      </Suspense>
    </Modal>
  );
}
