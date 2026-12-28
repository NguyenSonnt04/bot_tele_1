const PAGE_SIZE = 6;

export function orderListPage(total: number, requested: number, english = false) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, requested));
  const navigation = [];
  if (page > 1) navigation.push({ label: english ? '‹ Previous' : '‹ Trang trước', data: 'orders:page:' + (page - 1) });
  if (page < pages) navigation.push({ label: english ? 'Next ›' : 'Trang sau ›', data: 'orders:page:' + (page + 1) });
  return { page, pages, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, navigation };
}
