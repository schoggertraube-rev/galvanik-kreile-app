import { OrderCardAppAdapter } from "../OrderCardAppAdapter";
export default async function OrderDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ pos?: string | string[]; von?: string; werkzeug?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const pos = query?.pos;
  const werkstatt = query?.von === "werkstatt";
  const tool = werkstatt ? query?.werkzeug : undefined;
  const focus = tool === "report" || tool === "work-time" || tool === "extra-work" || tool === "extra-work-approval" ? tool : undefined;
  return <OrderCardAppAdapter orderId={id} initialItemId={typeof pos === "string" && pos ? pos : undefined}
    initialFocus={focus} fallbackHref={werkstatt ? "/warendurchlauf" : "/orders"}/>;
}
