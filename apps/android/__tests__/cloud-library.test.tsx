import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { useCloudOrganizer } from '@chat/contracts/use-cloud-organizer';
import { useCloudCheckout } from '@chat/contracts/use-cloud-checkout';

test('organizing Cloud keeps private items separate and refreshes after restoration', async () => {
  const file = { id: 'file', conversationId: 'mine', body: null };
  const deleted = { ...file, id: 'deleted', deletedAt: '2026-01-01' };
  const folder = { id: 'work', name: 'Công việc' };
  const restored = jest.fn();
  const api = {
    errorMessage: () => 'Lỗi',
    authenticated: jest.fn(async (path: string, body?: unknown) => {
      if (path === '/cloud/folders') return body ? folder : [folder];
      if (path === '/cloud/items?folder=trash')
        return { items: [deleted], nextCursor: null };
      return {
        items: [
          file,
          deleted,
          { ...file, id: 'other', conversationId: 'other' },
        ],
        nextCursor: null,
      };
    }) as jest.Mock,
  };
  let lib!: ReturnType<typeof useCloudOrganizer>;
  function Library() {
    lib = useCloudOrganizer(api, 'mine', restored);
    return null;
  }
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => {
      tree = Renderer.create(<Library />);
    });
    expect(lib.items).toEqual([file]);
    await act(async () => lib.setName(folder.name));
    await act(async () => lib.create());
    expect(lib.folder).toBe(folder.id);
    await act(async () => lib.move(file.id, null));
    expect(api.authenticated).toHaveBeenCalledWith(
      '/cloud/items/file',
      { folderId: null },
      'PUT',
    );
    expect(lib.items).toEqual([]);
    await act(async () => lib.select('trash'));
    expect(lib.items).toEqual([deleted]);
    await act(async () => lib.restore(deleted.id));
    expect(api.authenticated).toHaveBeenCalledWith(
      '/cloud/items/deleted/restore',
      {},
    );
    expect(restored).toHaveBeenCalledTimes(1);
    expect(lib.items).toEqual([]);
  } finally {
    await act(async () => tree.unmount());
  }
});

test('Cloud checkout polls the selected order, applies the upgrade once and stops polling', async () => {
  jest.useFakeTimers();
  const onPaid = jest.fn();
  let confirmed = false;
  const api = {
    authenticated: jest.fn(async (path: string) => {
      if (path === '/cloud/invoices') return [];
      if (path === '/cloud/orders')
        return {
          code: 'PPGC123',
          expiresAt: new Date(Date.now() + 900000).toISOString(),
        };
      return {
        tier: confirmed ? 'plus' : 'free',
        plans: [{ id: 'plus_monthly', billing: 'monthly', revision: 2 }],
        orderPaid: confirmed && path.endsWith('order=PPGC123'),
      };
    }) as jest.Mock,
    errorMessage: () => 'Lỗi',
  };
  let checkout!: ReturnType<typeof useCloudCheckout>;
  function Checkout() {
    checkout = useCloudCheckout(api, onPaid);
    return null;
  }
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => {
      tree = Renderer.create(<Checkout />);
    });
    await act(async () => checkout.buy(checkout.plans[0]!));
    expect(api.authenticated).toHaveBeenCalledWith('/cloud/orders', {
      plan: 'plus_monthly',
      revision: 2,
    });
    expect(checkout.paid).toBe(false);
    confirmed = true;
    await act(async () => jest.advanceTimersByTimeAsync(3000));
    expect(checkout.status?.tier).toBe('plus');
    expect(checkout.paid).toBe(true);
    expect(checkout.order).toBeUndefined();
    const requests = api.authenticated.mock.calls.length;
    await act(async () => jest.advanceTimersByTimeAsync(10000));
    expect(api.authenticated).toHaveBeenCalledTimes(requests);
    expect(onPaid).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => tree.unmount());
    jest.useRealTimers();
  }
});
