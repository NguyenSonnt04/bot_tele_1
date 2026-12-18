import { describe, expect, it } from 'vitest';
import { orderListPage } from './order-list';

describe('order history', () => {
  it.each([0, 1, 6])('hides navigation for %i orders', total => {
    expect(orderListPage(total, 1)).toMatchObject({ page: 1, pages: 1, navigation: [] });
  });

  it.each([
    [7, 1, 0, ['orders:page:2']],
    [13, 2, 6, ['orders:page:1', 'orders:page:3']],
    [13, 3, 12, ['orders:page:2']],
    [12, 3, 6, ['orders:page:1']],
  ] as const)('paginates %i orders on requested page %i', (total, requested, skip, buttons) => {
    const result = orderListPage(total, requested);
    expect(result.skip).toBe(skip);
    expect(result.take).toBe(6);
    expect(result.navigation.map(button => button.data)).toEqual(buttons);
  });
});
