import type { Metadata } from "next"
import { UploadLinkClient } from "@/components/sistema/social/upload-link-client"

export const metadata: Metadata = {
  title: "Subir piezas · Quepia",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
}

export const dynamic = "force-dynamic"

export default async function UploadLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <UploadLinkClient token={decodeURIComponent(token)} />
}
