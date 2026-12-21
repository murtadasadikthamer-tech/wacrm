import { redirect } from "next/navigation";

// Public registration is disabled. Accounts are provisioned by an
// administrator through Supabase Authentication.
export default function SignupPage() {
  redirect("/login");
}
