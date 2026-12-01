/** The intake rule is independent of the database client and leaves authorization to callers. */
export function formatOpenIntakePredicate<T>(sql: (parts: TemplateStringsArray, ...values: unknown[]) => T, row: unknown): T {
 return sql`${row}.aussortiert IS NULL AND ${row}.einsatz NOT IN ('erledigt','info') AND (${row}.einsatz='offen' OR ${row}.zuordnung='offen')`;
}
