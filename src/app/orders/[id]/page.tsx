import { OrderCardAppAdapter } from "../OrderCardAppAdapter";
export default async function OrderDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ pos?: string | string[] }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const pos = query?.pos;
  return <OrderCardAppAdapter orderId={id} initialItemId={typeof pos === "string" && pos ? pos : undefined} fallbackHref="/orders"/>;
}
