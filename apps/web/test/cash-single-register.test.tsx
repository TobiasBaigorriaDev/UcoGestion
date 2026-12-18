import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CashOperations, type CashWorkspaceData } from '../src/features/cash/cash-operations';
import { ensureMainRegister } from '../src/features/cash/cash-register-management';
import { ApiProblemError } from '../src/lib/api/client';

const org = '00000000-0000-4000-8000-000000000001', branch = '00000000-0000-4000-8000-000000000002';
const device = '00000000-0000-4000-8000-000000000003', register = '00000000-0000-4000-8000-000000000004';
const empty: CashWorkspaceData = { actorUserId: org, registers: [], devices: [{ id: device, status: 'ACTIVE' }], sessions: [] };
const one: CashWorkspaceData = { ...empty, registers: [{ id: register, name: 'Caja principal', available: true }] };
const opening = { branchId: branch, cashRegisterId: register, deviceId: device, openingCash: '1500.00' };
const view = (data: CashWorkspaceData, role: 'OWNER' | 'CASHIER', onCommand = vi.fn().mockResolvedValue({}), createRegister = vi.fn().mockResolvedValue(register)) => {
  render(<CashOperations organizationId={org} branchId={branch} role={role} data={data} localDeviceId={device}
    onCommand={onCommand} createRegister={createRegister} onReload={vi.fn()} />);
  return { onCommand, createRegister };
};
const start = async () => {
  await userEvent.type(screen.getByRole('textbox', { name: '¿Con cuánto efectivo empezás?' }), '1.500');
  await userEvent.click(screen.getByRole('button', { name: 'Abrir turno' }));
};
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('D09 single register', () => {
  it('creates Caja principal when the owner opens the first shift', async () => {
    const { onCommand, createRegister } = view(empty, 'OWNER');
    expect(screen.queryByRole('combobox', { name: 'Caja' })).toBeNull();
    await start();
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith('open', opening, expect.any(String)));
    expect(createRegister).toHaveBeenCalledTimes(1);
  });

  it('reuses the created register when opening has to be retried', async () => {
    const onCommand = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
    const { createRegister } = view(empty, 'OWNER', onCommand);
    await start();
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: 'Abrir turno' }));
    await waitFor(() => expect(onCommand).toHaveBeenCalledTimes(2));
    expect(createRegister).toHaveBeenCalledTimes(1);
    expect(onCommand.mock.calls[1]).toEqual(onCommand.mock.calls[0]);
  });

  it('does not open anything when the register could not be created', async () => {
    const createRegister = vi.fn().mockRejectedValue(new ApiProblemError({ status: 403, code: 'CASH_REGISTER_MANAGEMENT_FORBIDDEN', message: 'Sin permiso.' }));
    const { onCommand } = view(empty, 'OWNER', undefined, createRegister);
    await start();
    expect((await screen.findByRole('alert')).textContent).toContain('Sin permiso.');
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('asks only for the cash when there is one register', async () => {
    const { onCommand, createRegister } = view(one, 'CASHIER');
    expect(screen.queryByRole('combobox', { name: 'Caja' })).toBeNull();
    await start();
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith('open', opening, expect.any(String)));
    expect(createRegister).not.toHaveBeenCalled();
  });

  it('keeps the choice when several registers are free', () => {
    view({ ...one, registers: [...one.registers, { id: org, name: 'Caja 2', available: true }] }, 'CASHIER');
    expect(screen.getByRole('combobox', { name: 'Caja' })).toBeDefined();
  });

  it('tells a cashier who can set up the first register', () => {
    view(empty, 'CASHIER');
    expect(screen.queryByRole('button', { name: 'Abrir turno' })).toBeNull();
    expect(screen.getByText(/Pedile al dueño o a un administrador que abra la caja por primera vez/)).toBeDefined();
  });
});

it('D09 finds Caja principal again after a lost creation response', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    if (String(input).endsWith('/auth/csrf')) return Response.json({ csrfToken: 'csrf' });
    if (init?.method === 'POST') return new Response(JSON.stringify({ type: 'about:blank', title: 'Conflicto', status: 409,
      code: 'CASH_REGISTER_NAME_CONFLICT', detail: 'Ya existe.', instance: '/', traceId: 't' }), { status: 409, headers: { 'content-type': 'application/problem+json' } });
    return Response.json({ cashRegisters: [{ id: register, branchId: branch, name: 'Caja principal', status: 'ACTIVE', version: 1 }] });
  }));
  expect(await ensureMainRegister(org, branch)).toBe(register);
});
