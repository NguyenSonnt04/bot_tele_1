export function ModulePlaceholderPage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-2">
      <h1 className="text-lg font-bold text-slate-900">{title}</h1>
      <p className="text-sm text-slate-600">{description}</p>
      <p className="text-xs text-indigo-600 pt-2">
        Backend API đã sẵn sàng — UI chi tiết sẽ hoàn thiện ở Bước 2.
      </p>
    </div>
  );
}
