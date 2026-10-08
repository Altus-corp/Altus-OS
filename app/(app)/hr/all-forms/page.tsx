import { redirect } from "next/navigation";

/** Legacy entry point. The form register now lives inside HR Record. */
export default function AllFilledFormsPage() {
  redirect("/hr/record?view=forms");
}
