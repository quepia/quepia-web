import { notFound } from "next/navigation"
import { getProposalByToken } from "@/lib/sistema/actions/proposals"
import { ProposalClientView } from "@/components/sistema/quepia/proposal-client-view"

interface PageProps {
  params: Promise<{
    token: string
  }>
}

export default async function ProposalPage({ params }: PageProps) {
  const { token } = await params
  const proposal = await getProposalByToken(token)

  if (!proposal) {
    notFound()
  }

  return <ProposalClientView proposal={proposal} />
}
