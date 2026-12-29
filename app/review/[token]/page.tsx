import { redirect } from "next/navigation"

/** Los enlaces de revisión viejos llevan al portal, donde hoy se aprueban las entregas. */
export default function LegacyReviewPage() {
    redirect("/cliente/login")
}
