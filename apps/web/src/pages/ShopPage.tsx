import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Landmark, Package, QrCode, Send, Wallet } from 'lucide-react';
import { formatVnd, salePrice, type SaleTerms } from '@bot/shared';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';

type Product = { terms: SaleTerms; preorder: boolean; preorderQuantity: number | null; id: number | string; name: string; description?: string; category?: string; priceVnd: number | string; maxQuantity: number };
type Catalog = { name: string; vietQrEnabled: boolean; momoAmounts?: boolean; products: Product[] };
type QrMethod = 'BANKING' | 'MOMO';
type Session = { token: string; telegramUrl: string; expiresAt: string; productId?: string; quantity?: number; currentOnly?: boolean; qrMethod?: QrMethod };
type Order = {
  orderCode: string; status: string; name?: string; quantity: number; totalVnd: number | string;
  paidVnd: number | string; dueVnd: number | string; reservedUntil: string | null; qrUrl: string | null;
  transferContent: string;
  momoOffsetVnd?: number;
  qrMethod?: QrMethod;
  payment: { bankCode: string; accountNumber: string; accountHolder: string } | null;
  deliveryPrompt?: string | null;
  deliveryStep?: number;
};
type Checkout = { buyer: { name: string } | null; order: Order | null };

async function request<T>(path: string, method = 'GET', token?: string, body?: unknown): Promise<T> {
  const res = await fetch('/api/shop/' + path, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    throw Object.assign(new Error(Array.isArray(data.message) ? data.message.join(', ') : data.message || 'Không thể kết nối cửa hàng.'), {
      status: res.status,
    });
  }
  return data as T;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), 1800);
    return () => window.clearTimeout(timer);
  }, [result]);
  return <Button type="button" variant="ghost" size="sm" aria-label={'Sao chép ' + label}
    onClick={async () => {
      try {
        await navigator.clipboard.writeText(value);
        setResult('copied');
      } catch {
        setResult('failed');
      }
    }}>
    {result === 'copied' ? <Check className="size-4" /> : <Copy className="size-4" />}
    <span aria-live="polite">{result === 'copied' ? 'Đã chép' : result === 'failed' ? 'Hãy sao chép thủ công' : 'Sao chép'}</span>
  </Button>;
}

function OrderPayment({ order, onNew, cancel, cancelling }: {
  order: Order; onNew: () => void; cancel: () => void; cancelling: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [newPurchase, setNewPurchase] = useState(false);
  const { payment, qrUrl, status, orderCode } = order;
  const [now, setNow] = useState(Date.now());
  const [failedQr, setFailedQr] = useState('');
  useEffect(() => {
    if (!order.reservedUntil || status !== 'PENDING_PAYMENT') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [order.reservedUntil, status]);
  const seconds = order.reservedUntil ? Math.max(0, Math.ceil((Date.parse(order.reservedUntil) - now) / 1000)) : 0;
  const payable = payment && status === 'PENDING_PAYMENT' && seconds > 0 && BigInt(order.dueVnd) > 0n;
  const partial = payable && BigInt(order.paidVnd) > 0n;
  const momo = !!order.momoOffsetVnd && !partial;
  const expired = status === 'EXPIRED' || (status === 'PENDING_PAYMENT' && seconds === 0);
  const deliveryText: Record<string, string> = {
    PAID: order.deliveryPrompt ? 'Đã nhận đủ tiền. Vui lòng gửi thông tin bên dưới để nhận hàng.' : 'Đã nhận đủ tiền. Shop đang chuẩn bị gửi hàng qua Telegram.',
    DELIVERED: 'Đã gửi hàng vào cuộc trò chuyện Telegram của bạn.',
    EXCEPTION: 'Đơn cần shop kiểm tra. Hãy gửi mã đơn qua Telegram nếu cần hỗ trợ.',
    CANCELLED: 'Đơn đã hủy.',
    REFUNDED: 'Đơn đã được hoàn tiền.',
  };
  return <>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">Đơn {orderCode}</h2>
      {payable && <span className="rounded-md bg-muted px-2.5 py-1 text-sm tabular-nums">
        Hạn thanh toán {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </span>}
    </div>
    <p className="text-sm text-muted-foreground">{order.name} × {order.quantity}</p>
    {partial && <p className="mt-2 text-sm">Tổng đơn {formatVnd(order.totalVnd)} · Đã nhận {formatVnd(order.paidVnd)}</p>}
    <p className="mb-4 mt-1 text-3xl font-semibold tracking-tight tabular-nums">
      {partial && <span className="block text-sm font-medium tracking-normal">Còn phải trả</span>}
      {formatVnd(partial ? order.dueVnd : order.totalVnd)}
    </p>
    {payable && (momo
      ? <p className="mb-4 text-sm"><strong>MoMo</strong> · Tổng tiền đã gồm {order.momoOffsetVnd}đ định danh. Chuyển đúng số tiền một lần trước khi QR hết hạn.</p>
      : <p className="mb-4 text-sm">{partial ? 'Chỉ chuyển phần còn thiếu bằng ứng dụng ngân hàng. Giữ nguyên mã đơn và không dùng lại QR cũ.'
        : 'Dùng ứng dụng ngân hàng và giữ nguyên mã đơn. MoMo có thể làm mất nội dung chuyển khoản.'}</p>)}
    {!partial && BigInt(order.paidVnd) > 0n && <p className="mb-4 text-sm">Đã ghi nhận {formatVnd(order.paidVnd)}</p>}
    {payable ? <>
      <div className="border-y border-border py-5 text-center">
        {qrUrl && failedQr !== qrUrl && <img key={qrUrl} src={qrUrl} onError={() => setFailedQr(qrUrl)}
          referrerPolicy="no-referrer" width={208} height={208}
          alt={'Mã VietQR cho đơn ' + orderCode} className="mx-auto block rounded-md bg-white p-2" />}
        <p className="mt-2 text-sm text-muted-foreground">
          {!qrUrl || failedQr === qrUrl ? 'Ảnh QR chưa tải được. Nếu chuyển bằng ứng dụng ngân hàng, hãy giữ nguyên số tiền và nội dung bên dưới.'
            : momo ? 'Quét bằng MoMo. Không làm tròn số tiền hoặc dùng lại QR cũ.'
              : 'Quét bằng ứng dụng ngân hàng hoặc sao chép thông tin chuyển khoản.'}
        </p>
      </div>
      <dl className="mt-4 divide-y divide-border text-sm">
        {[
          ['Ngân hàng', payment.bankCode, ''],
          ['Chủ tài khoản', payment.accountHolder, ''],
          ['Số tài khoản', payment.accountNumber, payment.accountNumber],
          ['Còn phải trả', formatVnd(order.dueVnd), String(order.dueVnd)],
          ['Nội dung chuyển khoản', order.transferContent, order.transferContent],
        ].map(([label, value, copy]) => <div key={label} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 py-1.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="flex flex-wrap items-center gap-1 font-medium"><span className="break-all tabular-nums">{value}</span>
            {copy && <CopyButton key={copy} value={copy} label={label.toLowerCase()} />}
          </dd>
        </div>)}
      </dl>
      <p className="mt-4 text-sm text-muted-foreground" role="status">
        {BigInt(order.paidVnd) > 0n ? 'Đang chờ khoản chuyển bổ sung.' : 'Đang chờ ngân hàng xác nhận.'}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={onNew} disabled={cancelling}>Mua đơn mới</Button>
        {!partial && !confirming && <Button type="button" variant="outline" onClick={() => setConfirming(true)}>Huỷ đơn</Button>}
        {!partial && confirming && <div className="space-y-2">
          <p className="text-sm">Chỉ huỷ khi bạn chưa chuyển tiền. Sau khi huỷ, không sử dụng lại QR này.</p>
          <Button type="button" disabled={cancelling} onClick={cancel}>{cancelling ? 'Đang huỷ…' : 'Xác nhận huỷ đơn'}</Button>
          <Button type="button" variant="ghost" disabled={cancelling} onClick={() => setConfirming(false)}>Giữ đơn</Button>
        </div>}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">Đơn này vẫn chờ thanh toán đến khi hết hạn. Bạn có thể mở lại trong mục Đơn hàng trên Telegram.</p>
    </> : <>
      <p className="rounded-md bg-muted p-3 text-sm leading-relaxed" role="status">{expired
        ? 'Hóa đơn đã hết hạn. Nếu tiền đã chuyển, hãy theo dõi tại đây hoặc gửi mã đơn cho shop qua Telegram.'
        : deliveryText[status] ?? 'Đang kiểm tra trạng thái đơn hàng.'}</p>
      {['EXCEPTION', 'PAID'].includes(status) && !order.deliveryPrompt && <div className="mt-4 space-y-2">
        {newPurchase ? <>
          <p className="text-sm">Đơn {orderCode} đã nhận tiền. Không chuyển lại. Bạn vẫn có thể theo dõi đơn này trong Telegram.</p>
          <Button type="button" onClick={onNew}>Xác nhận mua riêng đơn khác</Button>
          <Button type="button" variant="ghost" onClick={() => setNewPurchase(false)}>Ở lại</Button>
        </> : <Button type="button" variant="outline" onClick={() => setNewPurchase(true)}>Mua đơn mới</Button>}
      </div>}
      {(expired || ['DELIVERED', 'CANCELLED', 'REFUNDED'].includes(status)) &&
        <Button type="button" variant="outline" onClick={onNew} className="mt-4">Mua đơn mới</Button>}
    </>}
  </>;
}

function Shop({ botId }: { botId: string }) {
  const storageKey = 'botdesk-shop:' + botId;
  const [session, setSession] = useState<Session | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) || 'null'); }
    catch { return null; }
  });
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(session?.productId ?? '');
  const [currentOnly, setCurrentOnly] = useState(session?.currentOnly ?? false);
  const [quantity, setQuantity] = useState(String(session?.quantity ?? 1));
  const [qrMethod, setQrMethod] = useState<QrMethod>(session?.qrMethod === 'MOMO' ? 'MOMO' : 'BANKING');
  const qc = useQueryClient();
  function saveSession(next: Session | null) {
    setSession(next);
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Checkout can continue in this tab. */ }
  }
  const checkoutKey = ['shop-checkout', botId, session?.token];
  const checkout = useQuery({
    queryKey: checkoutKey,
    queryFn: () => request<Checkout>(botId + '/checkout' + (session?.currentOnly ? '?currentOnly=1' : ''), 'GET', session?.token),
    enabled: !!session,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: query => {
      if ((query.state.error as { status?: number } | null)?.status === 404) return false;
      const result = query.state.data;
      if (!result?.buyer) return 2000;
      if (!result.order || ['DELIVERED', 'REFUNDED', 'CANCELLED'].includes(result.order.status)) return false;
      return result.order.status === 'EXPIRED' ? 10_000 : 3000;
    },
  });
  // A failed refresh can leave an old QR in the cache after a partial or full payment.
  const expiredSession = (checkout.error as { status?: number } | null)?.status === 404;
  const statusUnavailable = checkout.isError && !expiredSession;
  const order = expiredSession ? null : checkout.data?.order;
  const buyer = expiredSession ? null : checkout.data?.buyer;
  const priceToken = buyer ? session?.token : undefined;
  const catalog = useQuery({
    queryKey: ['shop-catalog', botId, priceToken],
    queryFn: () => request<Catalog>(botId, 'GET', priceToken),
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: order ? false : 60_000,
  });
  const results = catalog.data?.products.filter(p =>
    [p.name, p.category, p.description].join(' ').toLocaleLowerCase('vi').includes(search.trim().toLocaleLowerCase('vi')));
  const vietQrPaused = catalog.data?.vietQrEnabled === false;
  const selected = catalog.data?.products.find(item => String(item.id) === selectedId);
  const momoUnavailable = qrMethod === 'MOMO' && !catalog.data?.momoAmounts && !selected?.preorder;
  const n = Number(quantity);
  const validQuantity = !!selected && Number.isInteger(n) && n >= selected.terms.minQuantity && n <= selected.maxQuantity;
  const unitPrice = selected && validQuantity ? salePrice(selected.terms, n) : 0n;

  const start = useMutation({
    mutationFn: () => request<Session>(botId + '/session', 'POST'),
    onSuccess: next => saveSession({ ...next, productId: selectedId, quantity: n, currentOnly, qrMethod }),
  });
  const buy = useMutation({
    mutationFn: () => request<Order | null>(botId + '/checkout', 'POST', session?.token, { productId: selectedId, quantity: n, qrMethod, quotedUnitPriceVnd: String(unitPrice) }),
    onSuccess: result => {
      qc.setQueryData<Checkout>(checkoutKey, current => ({ buyer: current?.buyer ?? null, order: result }));
      qc.invalidateQueries({ queryKey: checkoutKey });
      qc.invalidateQueries({ queryKey: ['shop-catalog', botId] });
    },
    onError: () => {
      qc.invalidateQueries({ queryKey: checkoutKey });
      qc.invalidateQueries({ queryKey: ['shop-catalog', botId] });
    },
  });
  const cancel = useMutation({
    mutationFn: (orderCode: string) => request(botId + '/checkout/cancel', 'POST', session?.token, { orderCode }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: checkoutKey });
      qc.invalidateQueries({ queryKey: ['shop-catalog', botId] });
    },
  });
  const preorder = useMutation({
    mutationFn: (input: { productId: string; quantity: number }) =>
      request(botId + '/preorder', 'POST', session?.token, input),
    onSettled: () => qc.invalidateQueries({ queryKey: ['shop-catalog', botId] }),
  });
  const answer = useMutation({
    mutationFn: (body: { orderCode: string; answer: string; step?: number }) =>
      request(botId + '/checkout/delivery-answer', 'POST', session?.token, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: checkoutKey }),
  });

  function newOrder() {
    setCurrentOnly(true);
    setQrMethod('BANKING');
    setSelectedId('');
    setQuantity('1');
    qc.invalidateQueries({ queryKey: ['shop-catalog', botId] });
    buy.reset();
    cancel.reset();
    preorder.reset();
    answer.reset();
    start.reset();
    saveSession(null);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validQuantity || vietQrPaused || momoUnavailable || buy.isPending || start.isPending) return;
    if (preorder.isPending) return;
    if (buyer && selected?.preorder) preorder.mutate({ productId: selectedId, quantity: n });
    else if (buyer) buy.mutate();
    else if (!session || expiredSession) start.mutate();
  }

  return <div className="min-h-svh bg-muted/40 text-foreground">
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex min-h-16 max-w-6xl items-center gap-3 px-4 sm:px-8">
        <Package className="size-5 text-primary" aria-hidden="true" />
        <span className="min-w-0 wrap-anywhere text-lg font-semibold tracking-tight">{catalog.data?.name ?? 'Cửa hàng'}</span>
      </div>
    </header>
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-8 sm:py-12">
      <div className="grid items-start gap-8 lg:grid-cols-[1.1fr_1fr] lg:gap-12">
        <section className="min-w-0" aria-labelledby="shop-catalog">
          <h1 id="shop-catalog" className="mb-5 text-2xl font-semibold tracking-tight">Sản phẩm</h1>
          {catalog.isPending && <div className="h-24 animate-pulse rounded-md bg-muted motion-reduce:animate-none" aria-label="Đang tải sản phẩm" />}
          {catalog.isError && <p className="text-sm text-muted-foreground" role="status">{catalog.error.message}</p>}
          {catalog.data?.products.length === 0 && <p className="text-sm text-muted-foreground">Chưa có sản phẩm mở bán.</p>}
          {!!catalog.data?.products.length && <Input type="search" className="mb-4" value={search} onChange={e => setSearch(e.target.value)}
            aria-label="Tìm sản phẩm" placeholder="Tìm theo tên hoặc danh mục" />}
          {!results?.length && !!catalog.data?.products.length && <p className="mb-4 text-sm">Không tìm thấy sản phẩm phù hợp.</p>}
          <ul className="divide-y divide-border border-y border-border">
            {results?.map(product => {
              const id = String(product.id);
              return <li key={id}>
                <button type="button" disabled={!!order || buy.isPending || preorder.isPending || (product.maxQuantity === 0 && !product.preorderQuantity)} aria-pressed={selectedId === id}
                  onClick={() => {
                    setSelectedId(id);
                    const initialQty = (product.preorder && product.preorderQuantity) || product.terms.minQuantity;
                    setQuantity(String(initialQty));
                    buy.reset();
                    if (session) saveSession({ ...session, productId: id, quantity: initialQty });
                  }}
                  className="flex w-full items-start justify-between gap-4 rounded-sm px-3 py-4 text-left transition-colors hover:bg-background focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-background disabled:cursor-default">
                  <span className="min-w-0">
                    {product.category && <span className="mb-1 block text-sm text-muted-foreground">{product.category}</span>}
                    <span className={'block break-words font-semibold ' + (selectedId === id ? 'text-primary' : '')}>{product.name}</span>
                    {product.description && <span className="mt-1 block break-words text-sm text-muted-foreground">{product.description}</span>}
                  </span>
                  <span className="shrink-0 text-right text-sm font-medium tabular-nums">
                    {BigInt(product.terms.baseVnd) > BigInt(product.priceVnd) &&
                      <s className="block font-normal text-muted-foreground">{formatVnd(product.terms.baseVnd)}</s>}
                    {formatVnd(product.priceVnd)}
                    {product.preorder && <span className="block text-primary">Đặt trước</span>}
                    {product.maxQuantity === 0 && <span className="mt-1 block font-normal text-muted-foreground">Hết hàng</span>}
                  </span>
                </button>
              </li>;
            })}
          </ul>
        </section>

        <section aria-label="Thanh toán" className="min-w-0 rounded-lg border border-border bg-background p-5 sm:p-7 lg:sticky lg:top-6">
          {statusUnavailable && <div className="space-y-3">
            <p className="text-sm text-destructive" role="alert">
              Chưa xác minh được trạng thái {order ? `đơn ${order.orderCode}` : 'thanh toán'}. Vui lòng kiểm tra lại trước khi chuyển tiền.
            </p>
            <Button type="button" variant="outline" disabled={checkout.isFetching} onClick={() => checkout.refetch()}>Kiểm tra lại</Button>
          </div>}
          {order ? <>
            {!statusUnavailable && order.status === 'PENDING_PAYMENT' && order.qrMethod && order.qrMethod !== qrMethod &&
              <p className="mb-4 rounded-md bg-muted p-3 text-sm" role="status">
                Đây là đơn đã tạo với {order.qrMethod === 'MOMO' ? 'MoMo' : 'chuyển khoản ngân hàng'}.
                Hãy kiểm tra mã đơn và số tiền trước khi thanh toán.
              </p>}
            {!statusUnavailable && <OrderPayment key={order.orderCode} order={order} onNew={newOrder} cancel={() => cancel.mutate(order.orderCode)} cancelling={cancel.isPending} />}
            {cancel.isError && <p className="mt-2 text-sm text-destructive" role="alert">{cancel.error.message}</p>}
            {order.deliveryPrompt && ['PENDING_PAYMENT', 'PAID', 'DELIVERED'].includes(order.status) &&
              <form key={'delivery-' + order.orderCode + '-' + order.deliveryStep} className="mt-6 space-y-3 border-t border-border pt-4" onSubmit={event => {
                event.preventDefault();
                if (statusUnavailable || answer.isPending || cancel.isPending) return;
                answer.mutate({
                  orderCode: order.orderCode, step: order.deliveryStep,
                  answer: String(new FormData(event.currentTarget).get('answer') ?? '').trim(),
                });
              }}>
                <label className="block space-y-2 text-sm font-medium">
                  <span>{order.deliveryPrompt}</span>
                  <Textarea name="answer" required maxLength={1000} disabled={statusUnavailable || answer.isPending || cancel.isPending} />
                </label>
                {answer.isError && answer.variables.orderCode === order.orderCode && answer.variables.step === order.deliveryStep &&
                  <p className="text-sm text-destructive" role="alert">{answer.error.message}</p>}
                <Button variant="outline" disabled={statusUnavailable || answer.isPending || cancel.isPending}>Gửi thông tin nhận hàng</Button>
              </form>}
            {!order.deliveryPrompt && answer.isSuccess && answer.variables.orderCode === order.orderCode &&
              <p className="mt-4 text-sm text-muted-foreground" role="status">Đã gửi thông tin nhận hàng.</p>}
          </> : !statusUnavailable && <form onSubmit={submit} className="space-y-5">
            <div className="flex items-center gap-2">
              <QrCode className="size-5 text-primary" aria-hidden="true" />
              <h2 className="text-lg font-semibold">{selected?.preorder ? 'Đặt trước' : 'Thanh toán VietQR'}</h2>
            </div>
            {selected ? <>
              <div className="flex items-end justify-between gap-3 border-b border-border pb-4">
                <div className="min-w-0">
                  <p className="mb-2 wrap-anywhere font-medium">{selected.name}</p>
                  <label className="grid gap-1 text-sm text-muted-foreground">Số lượng
                    <Input value={quantity} type="number" inputMode="numeric" min={selected.terms.minQuantity} max={selected.maxQuantity} required disabled={buy.isPending}
                      className="w-24" onChange={event => {
                        setQuantity(event.target.value);
                        if (session) saveSession({ ...session, productId: selectedId, quantity: Number(event.target.value) });
                      }} />
                  </label>
                </div>
                <p className="text-lg font-semibold tabular-nums">{validQuantity ? formatVnd(unitPrice * BigInt(n)) : '—'}</p>
              </div>
              <div className="space-y-1 text-sm text-muted-foreground" aria-live="polite">
                <p>Số lượng từ {selected.terms.minQuantity} đến {selected.maxQuantity}.</p>
                {validQuantity && unitPrice < BigInt(selected.terms.baseVnd) &&
                  <p>Đơn giá {formatVnd(unitPrice)} · Tiết kiệm {formatVnd((BigInt(selected.terms.baseVnd) - unitPrice) * BigInt(n))}</p>}
                {selected.terms.tiers.filter(t => t.quantity <= selected.maxQuantity && t.quantity > n && salePrice(selected.terms, t.quantity) < unitPrice)
                  .sort((a,b) => a.quantity - b.quantity).map(t =>
                    <p key={t.quantity}>Từ {t.quantity} sản phẩm, giá {formatVnd(salePrice(selected.terms, t.quantity))}/sản phẩm.</p>)}
                {selected.preorder && <p>Giá tham khảo. Chưa thu tiền hoặc giữ kho. Bot sẽ mời bạn xác nhận giá và mua khi đủ hàng.</p>}
              </div>
              {!selected.preorder && !vietQrPaused && (catalog.data?.momoAmounts || momoUnavailable) && (
                <fieldset className="space-y-2" disabled={start.isPending || buy.isPending}>
                  <legend className="text-sm font-medium">Ứng dụng thanh toán</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(['BANKING', 'MOMO'] as const).map(method => {
                      const banking = method === 'BANKING';
                      return <Button key={method} type="button" variant="outline" aria-pressed={qrMethod === method}
                        disabled={!banking && !catalog.data?.momoAmounts}
                        className="h-11 min-w-0 gap-1.5 px-2 aria-pressed:border-primary aria-pressed:bg-primary/5 aria-pressed:text-primary"
                        onClick={() => {
                          setQrMethod(method);
                          buy.reset();
                          if (session) saveSession({ ...session, qrMethod: method });
                        }}>
                        {banking ? <Landmark /> : <Wallet />}
                        {banking ? 'Ngân hàng' : 'MoMo'}
                        {method === qrMethod && <Check aria-hidden="true" />}
                      </Button>;
                    })}
                  </div>
                  <p className="text-sm text-muted-foreground" role="status">
                    {momoUnavailable ? 'MoMo đang tạm ngưng. Vui lòng chọn Ngân hàng.'
                      : qrMethod === 'MOMO' ? 'MoMo cộng 1–99đ để nhận diện đơn. Tổng chính xác sẽ hiển thị trên QR.'
                        : 'Giữ nguyên giá. Dùng ứng dụng ngân hàng và giữ nguyên mã đơn khi chuyển khoản.'}
                  </p>
                </fieldset>
              )}
              {buyer ? <p className="text-sm" role="status">Nhận hàng qua <strong>{buyer.name}</strong>.</p>
                : <p className="text-sm text-muted-foreground">Xác nhận Telegram để shop gửi hàng vào đúng cuộc trò chuyện.</p>}
              {expiredSession && <p className="text-sm text-muted-foreground" role="status">Liên kết đã hết hạn. Hãy tạo liên kết mới.</p>}
              {(start.isError || buy.isError) && <p className="text-sm text-destructive" role="alert">{start.error?.message ?? buy.error?.message}</p>}
              {preorder.variables?.productId === selectedId && preorder.isError && <p role="alert">{preorder.error.message}</p>}
              {selected.preorderQuantity && <div className="text-sm" role="status">
                Đang chờ hàng × {selected.preorderQuantity}.
                <Button type="button" variant="ghost" disabled={preorder.isPending}
                  onClick={() => preorder.mutate({ productId: selectedId, quantity: 0 })}>Huỷ đặt trước</Button>
              </div>}
              {preorder.variables?.productId === selectedId && preorder.isSuccess && !preorder.variables.quantity &&
                <p className="text-sm" role="status">Đã huỷ đặt trước.</p>}
              {vietQrPaused ? <p className="text-sm text-muted-foreground" role="status">Cửa hàng đang tạm dừng tạo hóa đơn VietQR.</p>
              : session && !buyer && !expiredSession ? <div className="space-y-2">
                <Button asChild className="w-full"><a href={session.telegramUrl} target="_blank" rel="noreferrer">
                  <Send className="size-4" /> Mở Telegram để xác nhận</a></Button>
                <p className="text-center text-sm text-muted-foreground" role="status">Đang chờ bạn xác nhận trong bot.</p>
              </div> : <Button className="w-full" disabled={!validQuantity || momoUnavailable || start.isPending || buy.isPending || preorder.isPending}>
                {preorder.isPending ? 'Đang lưu…' : selected.preorder && buyer ? (selected.preorderQuantity ? 'Cập nhật đặt trước' : 'Xác nhận đặt trước') : buy.isPending ? 'Đang tạo đơn…' : start.isPending ? 'Đang tạo liên kết…' : buyer
                  ? (qrMethod === 'MOMO' ? 'Tạo đơn và lấy QR MoMo' : 'Tạo đơn và lấy QR ngân hàng') : 'Kết nối Telegram'}
              </Button>}
            </> : <p className="text-sm text-muted-foreground">Chọn một sản phẩm để tiếp tục.</p>}
          </form>}
        </section>
      </div>
    </main>
  </div>;
}

export function ShopPage() {
  const { botId = '' } = useParams();
  return <Shop key={botId} botId={botId} />;
}
