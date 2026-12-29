import { Download } from "lucide-react"
import type { InvoiceDocument } from "@/lib/invoicing/invoice-document"

// Muestra el mismo PDF que se descarga, así lo que se ve es lo que recibe el
// cliente.
export function ComprobanteViewer({ doc, pdfPath }: { doc: InvoiceDocument; pdfPath: string }) {
  const title = doc.title === "FACTURA" ? "Factura" : "Nota de crédito"
  return (
    <main className="flex h-[100svh] flex-col bg-sys-column">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-sys-line px-4 py-3 sm:px-6">
        <div className="min-w-0 max-w-full flex-1 basis-60">
          <h1 className="text-[15px] font-semibold tabular-nums text-sys-strong">
            {title} {doc.voucherClass} {doc.salesPoint}-{doc.number}
          </h1>
          <p className="mt-0.5 text-[13px] tabular-nums text-sys-dim">
            <span className="text-sys-soft">{doc.receiver.name}</span> · $ {doc.amount} · CAE {doc.cae}
            {doc.associated && ` · Corrige ${doc.associated}`}
          </p>
          {doc.isTest && <p className="mt-1 text-[12px] font-medium text-sys-warn">Homologación · sin validez fiscal</p>}
          {doc.warning && (
            <p className="mt-1 max-w-[80ch] text-[12px] text-sys-warn">
              {doc.warning.replace(/\.?$/, ".")} Los datos que falten en el encabezado se vuelven a buscar cuando abras el comprobante pasados 10 minutos.
            </p>
          )}
        </div>
        <a
          href={`${pdfPath}?download=1`}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-sys-accent px-3 text-[13px] font-medium text-sys-on transition-opacity hover:opacity-90 [@media(pointer:coarse)]:h-10"
        >
          <Download className="h-4 w-4" aria-hidden />
          Descargar PDF
        </a>
      </header>
      <iframe src={pdfPath} title={doc.fileName} className="min-h-0 w-full flex-1 bg-neutral-200" />
    </main>
  )
}
