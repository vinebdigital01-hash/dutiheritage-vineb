import { requireAuth } from "@/lib/auth";
import { waitUntil } from "@vercel/functions";
import { OPS_WRITE } from "@/lib/rbac";
import { Order, ORDER_STATUSES } from "@/models/Order";
import { connectDB } from "@/lib/mongodb";
import { handleApiError, jsonOk, jsonError } from "@/lib/api";
import {
  sendOrderConfirmed,
  sendOrderShipped,
  sendOrderDelivered,
  sendOrderCancelled,
} from "@/lib/automations";

type UpdateRow = {
  orderId: string;
  status?: string;
  awb?: string;
  courier?: string;
  trackingUrl?: string;
};

export async function POST(request: Request) {
  try {
    const authUser = await requireAuth(request, { admin: true, roles: OPS_WRITE });
    const actor = authUser.email || authUser.uid || "admin";
    const { updates }: { updates: UpdateRow[] } = await request.json();

    if (!updates || !Array.isArray(updates)) {
      return jsonError("Invalid payload: expected an array of updates", 400);
    }

    await connectDB();
    
    let successCount = 0;
    let errorCount = 0;
    const errors: string[] = [];
    const bulkPromises: Promise<unknown>[] = [];

    for (const row of updates) {
      if (!row.orderId) {
        errorCount++;
        errors.push("Missing orderId in row");
        continue;
      }

      const existingOrder = await Order.findOne({ orderId: row.orderId }).lean();
      if (!existingOrder) {
        errorCount++;
        errors.push(`Order not found: ${row.orderId}`);
        continue;
      }

      const updateData: {
        status?: string;
        paymentStatus?: string;
        trackingInfo?: { awb?: string | null; courier?: string | null; trackingUrl?: string | null };
      } = {};
      if (row.status && (ORDER_STATUSES as readonly string[]).includes(row.status)) {
        updateData.status = row.status;

        // Auto-update COD and Partial COD payment status when delivered
        if (
          row.status === "Delivered" &&
          (existingOrder.paymentStatus === "pending" ||
            existingOrder.paymentStatus === "partially_paid")
        ) {
          updateData.paymentStatus = "paid";
        }
      }

      if (row.awb || row.courier || row.trackingUrl) {
        // Find existing to merge tracking info
        if (!existingOrder) {
          errorCount++;
          errors.push(`Order not found: ${row.orderId}`);
          continue;
        }
        
        updateData.trackingInfo = {
          awb: row.awb ?? existingOrder.trackingInfo?.awb,
          courier: row.courier ?? existingOrder.trackingInfo?.courier,
          trackingUrl: row.trackingUrl ?? existingOrder.trackingInfo?.trackingUrl,
        };
      }

      if (Object.keys(updateData).length === 0) {
        errorCount++;
        errors.push(`No valid updates for order ${row.orderId}`);
        continue;
      }

      try {
        const result = await Order.findOneAndUpdate(
          { orderId: row.orderId },
          { $set: updateData },
          { new: true } // Need the updated doc
        );
        if (result) {
          successCount++;
          
          // Trigger Automations
          const prevStatus = existingOrder.status;
          const notifyBase = {
            email: result.customer?.email,
            phone: result.customer?.phone,
            name: result.customer?.name,
            orderId: result.orderId,
            customerId: result.customerId?.toString(),
          };

          if (updateData.status === "Confirmed" && prevStatus !== "Confirmed") {
            bulkPromises.push(
              sendOrderConfirmed({
                ...notifyBase,
                total: result.total,
              }).catch((e) => console.error("[bulk_order_confirmed]", e))
            );
          }

          if (updateData.status === "Shipped" && prevStatus !== "Shipped") {
            bulkPromises.push(
              sendOrderShipped({
                ...notifyBase,
                trackingUrl: result.trackingInfo?.trackingUrl,
                courier: result.trackingInfo?.courier,
                awb: result.trackingInfo?.awb,
              }).catch((e) => console.error("[bulk_order_shipped]", e))
            );
          }

          if (updateData.status === "Delivered" && prevStatus !== "Delivered") {
            bulkPromises.push(
              sendOrderDelivered(notifyBase).catch((e) =>
                console.error("[bulk_order_delivered]", e)
              )
            );
          }

          const wasRestoredStatus =
            prevStatus === "Cancelled" || prevStatus === "Returned";
          const isNextRestoredStatus =
            updateData.status === "Cancelled" || updateData.status === "Returned";

          if (isNextRestoredStatus && !wasRestoredStatus && Array.isArray(result.items)) {
            const { adjustInventory } = await import("@/services/inventory");
            await adjustInventory(
              result.items.map((l) => ({
                productId: l.productId,
                size: l.size || undefined,
                color: l.color || "",
                quantity: l.quantity,
              })),
              true,
              {
                reason: updateData.status === "Returned" ? "return" : "cancel",
                orderId: result.orderId,
                actor,
              }
            );
          }

          if (updateData.status === "Cancelled" && prevStatus !== "Cancelled") {
            bulkPromises.push(
              sendOrderCancelled({
                ...notifyBase,
                total: result.total,
                paymentMethod: result.paymentMethod,
              }).catch((e) => console.error("[bulk_order_cancelled]", e))
            );
          }

        } else {
          errorCount++;
          errors.push(`Order not found: ${row.orderId}`);
        }
      } catch (e: unknown) {
        errorCount++;
        const msg = e instanceof Error ? e.message : "Unknown error";
        errors.push(`Error updating ${row.orderId}: ${msg}`);
      }
    }

    if (bulkPromises.length > 0) {
      try {
        waitUntil(Promise.allSettled(bulkPromises));
      } catch {}
      await Promise.allSettled(bulkPromises);
    }

    return jsonOk({
      successCount,
      errorCount,
      errors
    });

  } catch (error) {
    return handleApiError(error);
  }
}
