"use client"

import { cn } from "@/lib/sistema/utils"
import { formatMoney, parseMoney } from "@/lib/sistema/money"
import { INPUT } from "../ui"

interface MoneyInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> {
    value: string
    onValueChange: (value: string) => void
    /** Sin moneda (un tipo de cambio) se muestra el número solo. */
    currency?: string
}

/**
 * Campo de importe en formato argentino. Cuando lo escrito lleva punto o coma
 * muestra qué se va a guardar, así "150.000" no deja dudas.
 */
export function MoneyInput({ value, onValueChange, currency, className, ...props }: MoneyInputProps) {
    const amount = parseMoney(value)
    const invalid = value.trim() !== "" && amount === null
    const showReading = amount !== null && /[.,]/.test(value)

    return (
        <div>
            <input
                {...props}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={value}
                onChange={(event) => onValueChange(event.target.value)}
                aria-invalid={invalid || undefined}
                className={cn(INPUT, "tabular-nums", className, invalid && "border-sys-danger focus:border-sys-danger")}
            />
            {invalid ? (
                <p className="mt-1 text-[12px] text-sys-danger">Escribilo como 150.000 o 150.000,50.</p>
            ) : showReading ? (
                <p className="mt-1 text-[12px] tabular-nums text-sys-dim">
                    = {currency ? formatMoney(amount, currency) : amount.toLocaleString("es-AR", { maximumFractionDigits: 6 })}
                </p>
            ) : null}
        </div>
    )
}
