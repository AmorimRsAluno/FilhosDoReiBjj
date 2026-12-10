/** Historical payments contain Portuguese labels; recurring payments use ISO months. */
export function formatMonthValue(value?: string | null): string {
  const label = typeof value === "string" ? value.trim() : "";
  if (!label) return "Mês não informado";
  const match = /^(\d{4})-(\d{2})(?:$|-\d{2}(?:T.*)?$)/.exec(label);
  if (!match) return label;
  const year = Number(match[1]),
    month = Number(match[2]);
  if (year < 1000 || month < 1 || month > 12) return label;
  return new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
  }).format(new Date(year, month - 1, 1));
}
