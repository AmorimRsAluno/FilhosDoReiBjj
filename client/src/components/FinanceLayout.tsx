import { useEffect, useId, useRef, type ReactNode } from "react";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import "./finance.css";

export function FinanceTabs({
  items,
  value,
  onChange,
  label,
}: {
  items: { id: string; label: string; count?: number }[];
  value: string;
  onChange: (id: string) => void;
  label: string;
}) {
  return (
    <div className="finance-tabs" role="tablist" aria-label={label}>
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={value === item.id}
          tabIndex={value === item.id ? 0 : -1}
          onClick={() => onChange(item.id)}
          onKeyDown={(e) => {
            let next = index;
            if (e.key === "ArrowRight") next = (index + 1) % items.length;
            else if (e.key === "ArrowLeft") next = (index + items.length - 1) % items.length;
            else if (e.key === "Home") next = 0;
            else if (e.key === "End") next = items.length - 1;
            else return;
            e.preventDefault();
            onChange(items[next].id);
            const target = e.currentTarget.parentElement?.children[next] as HTMLElement;
            target?.focus();
            target?.scrollIntoView({ block: "nearest", inline: "nearest" });
          }}
        >
          {item.label}
          {item.count !== undefined && <span>{item.count}</span>}
        </button>
      ))}
    </div>
  );
}
export function FinanceDialog({
  title,
  children,
  onClose,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.showModal();
    return () => {
      ref.current?.close();
      opener?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="finance-dialog"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="finance-dialog-content">
        <header>
          <div>
            <p className="finance-eyebrow">Financeiro · Filhos do Rei</p>
            <h2 id={id}>{title}</h2>
          </div>
          <button type="button" className="finance-icon-button" aria-label="Fechar" disabled={busy} onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
export function FinancePagination({
  page,
  total,
  pageSize,
  onChange,
}: {
  page: number;
  total: number;
  pageSize: number;
  onChange: (page: number) => void;
}) {
  const last = Math.max(0, Math.ceil(total / pageSize) - 1);
  return (
    <div className="finance-pagination">
      <span>
        {total ? `${page * pageSize + 1}–${Math.min((page + 1) * pageSize, total)} de ${total}` : "Nenhum registro"}
      </span>
      <div>
        <button type="button" aria-label="Página anterior" disabled={!page} onClick={() => onChange(page - 1)}>
          <ChevronLeft size={18} />
        </button>
        <span>
          {page + 1} / {last + 1}
        </span>
        <button type="button" aria-label="Próxima página" disabled={page >= last} onClick={() => onChange(page + 1)}>
          <ChevronRight size={18} />
        </button>
      </div>
    </div>
  );
}

// Financial due dates are calendar dates, not instants in UTC.
export function financeDate(value: string | null | undefined) {
  if (!value) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? match[3] + "/" + match[2] + "/" + match[1] : "—";
}
