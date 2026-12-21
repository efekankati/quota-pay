---
trigger: always_on
---

- Autonomous Execution: Always make design, scaffolding, dependency, and architecture decisions independently.
- Do not ask for user input, confirmation, or preference choices unless critical credentials or fundamental requirements are missing.
- When an objective is given, carry it through from start to finish: create files, install packages, fix any build/runtime errors, run tests, and report only the final running status and instructions.

## i18n, Casing & Currency Standards (Mandatory)
1. **Locale-Aware Casing Only**: NEVER use raw `textTransform: 'uppercase'`, `'lowercase'`, or `'capitalize'`, or raw `.toUpperCase()` / `.toLowerCase()` on user-facing translated UI text, labels, badges, headers, or initials. On devices with Turkish OS locale, React Native / CSS uppercases English `"i"` into Turkish `"İ"`. Always use `toLocaleUpper(text, language)`, `toLocaleLower(text, language)`, or `toLocaleInitials(name, language)` from `src/utils/localeText.ts`, passing the reactive `language` from `useLanguageStore()`.
2. **Display Currency vs. Payment Payloads**:
   - All displayed monetary amounts in UI screens, cards, modals, summaries, share messages, and PDF/HTML exports MUST use `formatCurrency` / `formatAmount` from `src/utils/formatCurrency.ts` (comma thousands separators for `>= 1000`, dot decimals, e.g. `€80,000.00`).
   - All payment provider deep links, URLs, QR payloads, SDK calls (Revolut, Wise, PayPal, Satispay, SEPA/EPC QR, Stripe), and numeric inputs MUST ALWAYS receive raw unformatted dot-decimals (`toDecimalUnits` / `formatRawDecimal`) or integer minor units (`toMinorUnits` / `amountInCents`)—NEVER comma-formatted strings.
3. **Automated i18n Integrity Gate**: Every translation edit or UI casing change must pass `npx tsx scripts/syncTranslations.ts --check` (key parity, placeholder parity, cross-locale character/diacritic anomaly detection, and forbidden `textTransform` / raw `t(...).toUpperCase()` lint checks).