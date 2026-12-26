import { useState } from "react";
import { Check, Clock, PackageCheck, XCircle } from "lucide-react";
import { api } from "../api";
import type { Order, OrderStatus, PublicUser } from "../types";

interface OrdersViewProps {
  user: PublicUser | null;
  orders: Order[];
  onRefreshOrders: () => Promise<void>;
  onOpenAuth: () => void;
}

const LIFECYCLE_STEPS: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

function formatStatusLabel(status: OrderStatus): string {
  return status.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
}

export function OrdersView({ user, orders, onRefreshOrders, onOpenAuth }: OrdersViewProps) {
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  if (!user) {
    return (
      <div className="mx-auto max-w-[1320px] px-4 py-16 text-center sm:px-6 lg:px-8">
        <h1 className="text-2xl font-bold text-ink">Track your Twiggy orders</h1>
        <p className="mt-2 text-sm text-ink-muted">
          Sign in to watch live status updates pushed straight from the order lifecycle simulator.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="mt-5 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover cursor-pointer"
        >
          Sign in
        </button>
      </div>
    );
  }

  const handleCancel = async (orderId: string) => {
    setCancellingId(orderId);
    setError("");
    try {
      await api.cancelOrder(orderId, "Cancelled from orders page");
      await onRefreshOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel order.");
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1040px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">Your orders</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Live order updates stream automatically through PLACED → ACCEPTED → PREPARING → OUT FOR DELIVERY → DELIVERED.
          </p>
        </div>
        <span className="font-mono text-xs tabular-nums text-ink-muted">
          {orders.length} total
        </span>
      </div>

      {error && (
        <p className="mt-4 rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      {orders.length === 0 ? (
        <div className="mt-8 rounded-xl border border-line bg-surface p-12 text-center">
          <PackageCheck className="mx-auto h-8 w-8 text-stone-400" />
          <p className="mt-3 text-base font-semibold text-ink">No orders placed yet</p>
          <p className="mt-1 text-sm text-ink-muted">
            Order through Genie or Explore and your live tracking timeline will appear here.
          </p>
        </div>
      ) : (
        <div className="mt-6 space-y-5">
          {orders.map((order) => {
            const currentIdx = LIFECYCLE_STEPS.indexOf(order.status);
            const canCancel = order.status === "PLACED" || order.status === "ACCEPTED";
            const cancelled = order.status === "CANCELLED";

            return (
              <article key={order.id} className="rounded-xl border border-line bg-surface p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs text-ink-muted font-mono tabular-nums">
                      {order.id} · Confirmed via {order.confirmationId}
                    </p>
                    <h2 className="mt-1 text-lg font-semibold text-ink">{order.restaurantName}</h2>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      {order.deliveryAddress} · ETA ~{order.etaMinutes} min
                    </p>
                  </div>
                  <div className="text-right">
                    <p
                      className={`text-sm font-semibold ${
                        cancelled
                          ? "text-danger"
                          : order.status === "DELIVERED"
                          ? "text-safe"
                          : "text-accent"
                      }`}
                    >
                      {formatStatusLabel(order.status)}
                    </p>
                    <p className="mt-0.5 font-mono text-sm font-medium tabular-nums text-ink">
                      ₹{order.total}
                    </p>
                  </div>
                </div>

                {/* 5-step lifecycle stepper */}
                {cancelled ? (
                  <div className="mt-5 flex items-center gap-2 rounded-lg bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger">
                    <XCircle className="h-4 w-4 shrink-0" />
                    <span>Order cancelled.</span>
                  </div>
                ) : (
                  <div className="mt-5 grid grid-cols-5 gap-2">
                    {LIFECYCLE_STEPS.map((step, idx) => {
                      const done = idx <= currentIdx;
                      return (
                        <div key={step} className="space-y-1.5">
                          <div className={`h-1.5 rounded-full ${done ? "bg-accent" : "bg-line"}`} />
                          <div className="flex items-center gap-1 text-[11px] font-medium text-ink-muted">
                            {done ? (
                              <Check className="h-3 w-3 shrink-0 text-accent" />
                            ) : (
                              <Clock className="h-3 w-3 shrink-0 text-stone-400" />
                            )}
                            <span className={`truncate ${done ? "text-ink" : ""}`}>
                              {formatStatusLabel(step)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <ul className="mt-5 divide-y divide-line border-t border-line pt-2 text-sm">
                  {order.items.map((item) => (
                    <li key={item.dishId} className="flex justify-between py-2">
                      <span className="text-ink">
                        {item.dishName} × {item.quantity}
                      </span>
                      <span className="font-mono tabular-nums text-ink-muted">
                        ₹{item.unitPrice * item.quantity}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                  <p className="text-xs text-ink-muted">
                    Latest update: {order.timeline[order.timeline.length - 1]?.note}
                  </p>
                  {canCancel && (
                    <button
                      type="button"
                      disabled={cancellingId === order.id}
                      onClick={() => void handleCancel(order.id)}
                      className="rounded-lg border border-danger/35 px-3.5 py-1.5 text-xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50 cursor-pointer"
                    >
                      {cancellingId === order.id ? "Cancelling..." : "Cancel order"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
