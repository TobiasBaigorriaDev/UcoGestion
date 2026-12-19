'use client';

import { createContext, useContext } from 'react';

export const OrganizationTimezone = createContext('UTC');

export function OrganizationTime({ value, timezone, dateOnly = false }: { value: string; timezone?: string; dateOnly?: boolean }) {
  const context = useContext(OrganizationTimezone);
  const date = new Date(value), options = { timeZone: timezone ?? context };
  return <time dateTime={value}>{dateOnly ? date.toLocaleDateString('es-AR', options) : date.toLocaleString('es-AR', options)}</time>;
}

/** Short date for dense lists: "12 oct, 12:30". */
export function OrganizationShortTime({ value, timezone }: { value: string; timezone?: string | undefined }) {
  const context = useContext(OrganizationTimezone);
  return <time dateTime={value}>{new Date(value).toLocaleString('es-AR', { timeZone: timezone ?? context,
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace('.', '')}</time>;
}
